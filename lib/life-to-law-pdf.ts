import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import type { LifeToLawSession } from "../db/life-to-law";
import { buildFreeFormDraft, LIFE_TO_LAW_PROCEDURES, type LifeToLawAnswers } from "./life-to-law";

export type LifeToLawPdfTemplate = Readonly<{ path: string; filename: string }>;

function value(answers: LifeToLawAnswers, key: string) {
  const answer = answers[key]?.trim();
  return !answer || answer === "__UNKNOWN__" ? "" : answer;
}

function today() {
  return new Intl.DateTimeFormat("pl-PL", { year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

function dateParts(raw: string) {
  const [year = "", month = "", day = ""] = raw.split("-");
  return { year, month, day };
}

function fitSize(font: PDFFont, text: string, maxWidth: number, preferred = 8, minimum = 5.5) {
  let size = preferred;
  while (size > minimum && font.widthOfTextAtSize(text, size) > maxWidth) size -= .25;
  return size;
}

function draw(page: PDFPage, font: PDFFont, text: string, x: number, y: number, maxWidth: number, preferred = 8) {
  if (!text) return;
  page.drawText(text, { x, y, size: fitSize(font, text, maxWidth, preferred), font, color: rgb(.03, .08, .18), maxWidth });
}

function drawLines(page: PDFPage, font: PDFFont, text: string, x: number, y: number, maxWidth: number, maxLines: number, preferred = 8.5, lineHeight = 12) {
  if (!text) return;
  const words = text.replace(/\s+/g, " ").trim().split(" ");
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, preferred) <= maxWidth || !current) current = candidate;
    else { lines.push(current); current = word; }
  }
  if (current) lines.push(current);
  const visible = lines.slice(0, maxLines);
  if (lines.length > maxLines && visible.length) visible[visible.length - 1] = `${visible[visible.length - 1].replace(/[.…]+$/, "")}…`;
  visible.forEach((line, index) => draw(page, font, line, x, y - index * lineHeight, maxWidth, preferred));
}

function mark(page: PDFPage, font: PDFFont, x: number, y: number) {
  page.drawText("X", { x, y, size: 12, font, color: rgb(.02, .05, .12) });
}

function lineRows(raw: string, columns: number, limit: number) {
  return raw.split(/\r?\n/).map((line) => line.split("|").map((item) => item.trim())).filter((row) => row.some(Boolean)).slice(0, limit).map((row) => Array.from({ length: columns }, (_, index) => row[index] ?? ""));
}

export function lifeToLawPdfTemplate(session: LifeToLawSession): LifeToLawPdfTemplate | null {
  if (session.procedureId === "IP-DOC-001") return { path: "/legal-forms/pl/international-protection/derived-tztc-layout.pdf", filename: "IP-DOC-001-wypelniony-wniosek-TZTC.pdf" };
  if (session.procedureId === "IP-EDU-001") return { path: "/legal-forms/pl/international-protection/derived-wyprawka-layout.pdf", filename: "IP-EDU-001-wypelniony-wniosek-o-wyprawke.pdf" };
  if (session.procedureId === "IP-EDU-002") return { path: "/legal-forms/pl/international-protection/derived-podreczniki-layout.pdf", filename: "IP-EDU-002-wypelniony-wniosek-o-podreczniki.pdf" };
  if (session.procedureId === "IP-SOC-001") {
    const household = value(session.answers, "household");
    const suffix = household === "family" ? "family" : household === "minor" ? "minor" : "single";
    return { path: `/legal-forms/pl/international-protection/derived-social-${suffix}-en-layout.pdf`, filename: `IP-SOC-001-wypelniony-wniosek-${suffix}.pdf` };
  }
  return null;
}

function fillEducation(pages: PDFPage[], font: PDFFont, answers: LifeToLawAnswers, textbook: boolean) {
  const page1 = pages[0];
  const page2 = pages[1];
  if (textbook) {
    draw(page1, font, value(answers, "fullName"), 72, 795, 220, 8.5);
    draw(page1, font, today(), 486, 795, 47, 6.5);
    draw(page1, font, value(answers, "systemNumber"), 72, 739, 220, 8.5);
    draw(page1, font, value(answers, "centre"), 72, 686, 220, 8.5);
    draw(page1, font, value(answers, "childName"), 92, 385, 430, 8.5);
    draw(page1, font, value(answers, "childSystemNumber"), 210, 331, 175, 8.5);
    draw(page1, font, value(answers, "child2Name"), 92, 249, 430, 8.5);
    draw(page1, font, value(answers, "child2SystemNumber"), 210, 195, 175, 8.5);
    draw(page1, font, value(answers, "child3Name"), 92, 113, 430, 8.5);
    if (page2) draw(page2, font, value(answers, "child3SystemNumber"), 210, 782, 175, 8.5);
  } else {
    draw(page1, font, value(answers, "fullName"), 72, 760, 220, 8.5);
    draw(page1, font, today(), 486, 760, 47, 6.5);
    draw(page1, font, value(answers, "systemNumber"), 72, 704, 220, 8.5);
    draw(page1, font, value(answers, "centre"), 72, 651, 220, 8.5);
    draw(page1, font, value(answers, "childName"), 92, 335, 430, 8.5);
    draw(page1, font, value(answers, "childSystemNumber"), 210, 281, 175, 8.5);
    draw(page1, font, value(answers, "child2Name"), 92, 211, 430, 8.5);
    draw(page1, font, value(answers, "child2SystemNumber"), 210, 157, 175, 8.5);
    if (page2) {
      draw(page2, font, value(answers, "child3Name"), 92, 762, 430, 8.5);
      draw(page2, font, value(answers, "child3SystemNumber"), 210, 707, 175, 8.5);
    }
  }
}

function fillTztc(pages: PDFPage[], font: PDFFont, answers: LifeToLawAnswers) {
  const [page1, page2, page3] = pages;
  const filing = dateParts(new Date().toISOString().slice(0, 10));
  draw(page1, font, filing.year, 351, 730, 38, 8);
  draw(page1, font, filing.month, 435, 730, 30, 8);
  draw(page1, font, filing.day, 506, 730, 30, 8);
  const replacement = value(answers, "reason") !== "first";
  mark(page1, font, 82, replacement ? 371 : 420);

  draw(page2, font, value(answers, "familyName").toUpperCase(), 277, 768, 254, 7.7);
  draw(page2, font, value(answers, "givenNames").toUpperCase(), 277, 746, 254, 7.7);
  draw(page2, font, value(answers, "fatherName").toUpperCase(), 277, 727, 254, 7.7);
  draw(page2, font, value(answers, "motherName").toUpperCase(), 277, 708, 254, 7.7);
  const birth = dateParts(value(answers, "birthDate"));
  draw(page2, font, birth.year, 278, 689, 55, 7.5);
  draw(page2, font, birth.month, 346, 689, 34, 7.5);
  draw(page2, font, birth.day, 397, 689, 34, 7.5);
  if (birth.year) draw(page2, font, String(Math.max(0, new Date().getFullYear() - Number(birth.year))), 510, 689, 24, 7.5);
  draw(page2, font, value(answers, "birthCountry").toUpperCase(), 278, 655, 252, 7.5);
  draw(page2, font, value(answers, "birthPlace").toUpperCase(), 278, 627, 252, 7.5);
  draw(page2, font, value(answers, "citizenship").toUpperCase(), 278, 608, 252, 7.5);
  draw(page2, font, value(answers, "addressTown").toUpperCase(), 240, 527, 290, 7.5);
  draw(page2, font, value(answers, "addressStreet").toUpperCase(), 240, 508, 290, 7.5);
  draw(page2, font, value(answers, "houseNumber").toUpperCase(), 240, 489, 116, 7.5);
  draw(page2, font, value(answers, "apartmentNumber").toUpperCase(), 456, 489, 75, 7.5);
  draw(page2, font, value(answers, "postalCode").toUpperCase(), 240, 461, 122, 7.5);
  const children = lineRows(value(answers, "children"), 2, 6);
  children.forEach((row, index) => {
    draw(page2, font, row[0], 75, 349 - index * 14.1, 195, 6.5);
    draw(page2, font, row[1], 281, 349 - index * 14.1, 105, 6.5);
  });
  mark(page2, font, replacement ? 171 : 86, 141);

  drawLines(page3, font, value(answers, "reasonDetails"), 72, 774, 470, 4, 8, 24);
  const previous = value(answers, "previousTztc").split(/\s+/);
  draw(page3, font, previous[0] ?? "", 123, 650, 48, 7.5);
  draw(page3, font, previous.slice(1).join(" "), 211, 650, 105, 7.5);
  const issued = dateParts(value(answers, "previousIssueDate"));
  draw(page3, font, issued.year, 157, 620, 58, 7.5); draw(page3, font, issued.month, 228, 620, 42, 7.5); draw(page3, font, issued.day, 284, 620, 42, 7.5);
  const expires = dateParts(value(answers, "previousExpiryDate"));
  draw(page3, font, expires.year, 157, 581, 58, 7.5); draw(page3, font, expires.month, 228, 581, 42, 7.5); draw(page3, font, expires.day, 284, 581, 42, 7.5);
  draw(page3, font, value(answers, "previousIssuer").toUpperCase(), 332, 554, 210, 7.2);
}

function fillSocial(pages: PDFPage[], font: PDFFont, answers: LifeToLawAnswers) {
  const page = pages[0];
  const household = value(answers, "household");
  const birth = dateParts(value(answers, "birthDate"));
  const geometry = household === "minor"
    ? { dateY: 751, fullNameY: 717, systemY: 693, birthY: 667, streetY: 607, postcodeY: 572, phoneY: 530, deliveryY: 474, justificationY: 284 }
    : household === "family"
      ? { dateY: 773, fullNameY: 745, systemY: 721, birthY: 695, streetY: 652, postcodeY: 617, phoneY: 576, deliveryY: 528, justificationY: 251 }
      : { dateY: 760, fullNameY: 732, systemY: 708, birthY: 682, streetY: 641, postcodeY: 606, phoneY: 565, deliveryY: 512, justificationY: 310 };
  draw(page, font, today(), 438, geometry.dateY, 76, 7.2);
  if (household === "minor") {
    draw(page, font, value(answers, "fullName"), 71, geometry.fullNameY, 190, 7.5);
    draw(page, font, value(answers, "systemNumber"), 116, geometry.systemY, 95, 7.5);
    draw(page, font, `${birth.day}${birth.month}${birth.year}`, 108, geometry.birthY, 105, 7.5);
    const minorBirth = dateParts(value(answers, "minorBirthDate"));
    draw(page, font, value(answers, "minorName"), 283, geometry.fullNameY, 190, 7.5);
    draw(page, font, value(answers, "minorSystemNumber"), 326, geometry.systemY, 95, 7.5);
    draw(page, font, `${minorBirth.day}${minorBirth.month}${minorBirth.year}`, 321, geometry.birthY, 105, 7.5);
  } else {
    draw(page, font, value(answers, "fullName"), 100, geometry.fullNameY, 170, 7.5);
    draw(page, font, value(answers, "systemNumber"), 116, geometry.systemY, 95, 7.5);
    draw(page, font, `${birth.day}${birth.month}${birth.year}`, 104, geometry.birthY, 105, 7.5);
  }
  draw(page, font, value(answers, "residenceStreet"), 71, geometry.streetY, 190, 7.2);
  draw(page, font, value(answers, "residencePostcode"), 71, geometry.postcodeY, 64, 7.2);
  draw(page, font, value(answers, "residenceCity"), 143, geometry.postcodeY, 125, 7.2);
  draw(page, font, value(answers, "newResidenceStreet"), 284, geometry.streetY, 230, 7.2);
  draw(page, font, value(answers, "newResidencePostcode"), 284, geometry.postcodeY, 64, 7.2);
  draw(page, font, value(answers, "newResidenceCity"), 356, geometry.postcodeY, 160, 7.2);
  draw(page, font, value(answers, "phone"), 78, geometry.phoneY, 175, 7.2);
  draw(page, font, value(answers, "deliveryAddress"), 71, geometry.deliveryY, 200, 7.2);
  if (household === "family") {
    const rows = lineRows(value(answers, "familyMembers"), 4, 5);
    rows.forEach((row, index) => {
      const y = 365 - index * 17.5;
      draw(page, font, row[0], 103, y, 135, 6.3); draw(page, font, row[1], 244, y, 82, 6.3); draw(page, font, row[2], 333, y, 94, 6.3); draw(page, font, row[3], 435, y, 87, 6.3);
    });
  }
  drawLines(page, font, value(answers, "justification"), 71, geometry.justificationY, 450, 2, 7.3, 15);
}

async function createFreeFormPdf(session: LifeToLawSession, fontBytes: Uint8Array) {
  const definition = LIFE_TO_LAW_PROCEDURES[session.procedureId];
  const content = buildFreeFormDraft(definition, session.answers) ?? "";
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const font = await pdf.embedFont(fontBytes, { subset: true });
  const pageSize: [number, number] = [595.28, 841.89];
  let page = pdf.addPage(pageSize);
  let y = 792;
  for (const paragraph of content.split("\n")) {
    const lines: string[] = [];
    const words = paragraph.split(/\s+/).filter(Boolean);
    let current = "";
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, 10) <= 475 || !current) current = candidate;
      else { lines.push(current); current = word; }
    }
    if (current || !words.length) lines.push(current);
    for (const line of lines) {
      if (y < 54) { page = pdf.addPage(pageSize); y = 792; }
      draw(page, font, line, 60, y, 475, 10);
      y -= 14;
    }
  }
  pdf.setTitle(`${session.procedureId} - projekt pisma AzylGo`);
  pdf.setSubject("Projekt pisma w procedurze ochrony międzynarodowej");
  return pdf.save();
}

export async function createLifeToLawPdf(
  session: LifeToLawSession,
  resources: Readonly<{ templateBytes?: Uint8Array; fontBytes: Uint8Array }>,
) {
  const template = lifeToLawPdfTemplate(session);
  if (!template) return createFreeFormPdf(session, resources.fontBytes);
  if (!resources.templateBytes) throw new Error("OFFICIAL_TEMPLATE_REQUIRED");
  const pdf = await PDFDocument.load(resources.templateBytes);
  pdf.registerFontkit(fontkit);
  const font = await pdf.embedFont(resources.fontBytes, { subset: true });
  const pages = pdf.getPages();
  if (session.procedureId === "IP-DOC-001") fillTztc(pages, font, session.answers);
  else if (session.procedureId === "IP-SOC-001") fillSocial(pages, font, session.answers);
  else fillEducation(pages, font, session.answers, session.procedureId === "IP-EDU-002");
  pdf.setTitle(`${session.procedureId} - wypełniony formularz UdSC`);
  pdf.setSubject("Oficjalny formularz UdSC wypełniony danymi użytkownika przez AzylGo");
  return pdf.save();
}
