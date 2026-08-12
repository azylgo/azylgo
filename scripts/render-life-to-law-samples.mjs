import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createLifeToLawPdf, lifeToLawPdfTemplate } from "../lib/life-to-law-pdf.ts";

const output = new URL("../tmp/pdfs/samples/", import.meta.url);
await mkdir(output, { recursive: true });
const fontBytes = await readFile(new URL("../public/legal-forms/fonts/DejaVuSans.ttf", import.meta.url));

const samples = [
  {
    id: "00000000-0000-4000-8000-000000000001", version: 1, procedureId: "IP-EDU-001", status: "review", eventText: "Dziecko potrzebuje wyprawki", currentQuestion: 8, createdAt: "2026-08-12", updatedAt: "2026-08-12",
    answers: { fullName: "ANNA ŻÓŁĆ", systemNumber: "1234567", centre: "DĘBAK", childName: "OLENA КОВАЛЬ", childSystemNumber: "7654321", child2Name: "MARK КОВАЛЬ", child2SystemNumber: "1122334" },
  },
  {
    id: "00000000-0000-4000-8000-000000000005", version: 1, procedureId: "IP-EDU-002", status: "review", eventText: "Dziecko potrzebuje podręczników", currentQuestion: 8, createdAt: "2026-08-12", updatedAt: "2026-08-12",
    answers: { fullName: "ANNA ŻÓŁĆ", systemNumber: "1234567", centre: "DĘBAK", childName: "OLENA КОВАЛЬ", childSystemNumber: "7654321", child2Name: "MARK КОВАЛЬ", child2SystemNumber: "1122334", child3Name: "IRYNA КОВАЛЬ", child3SystemNumber: "9988776" },
  },
  {
    id: "00000000-0000-4000-8000-000000000002", version: 1, procedureId: "IP-SOC-001", status: "review", eventText: "Potrzebuję pomocy poza ośrodkiem", currentQuestion: 10, createdAt: "2026-08-12", updatedAt: "2026-08-12",
    answers: { fullName: "OLENA КОВАЛЬ", household: "family", systemNumber: "1234567", birthDate: "1990-04-12", residenceStreet: "UL. TESTOWA 10/2", residencePostcode: "02-699", residenceCity: "WARSZAWA", newResidenceStreet: "UL. NOWA 5/7", newResidencePostcode: "00-001", newResidenceCity: "WARSZAWA", phone: "+48 500 600 700", deliveryAddress: "UL. NOWA 5/7, 00-001 WARSZAWA", justification: "Rodzina mieszka poza ośrodkiem i samodzielnie pokrywa koszty pobytu.", familyMembers: "MARK КОВАЛЬ | 2012-05-03 | SYN | 7654321\nIRYNA КОВАЛЬ | 2016-09-18 | CÓRKA | 1122334" },
  },
  {
    id: "00000000-0000-4000-8000-000000000006", version: 1, procedureId: "IP-SOC-001", status: "review", eventText: "Potrzebuję pomocy poza ośrodkiem", currentQuestion: 10, createdAt: "2026-08-12", updatedAt: "2026-08-12", sampleName: "IP-SOC-001-single",
    answers: { fullName: "OLENA КОВАЛЬ", household: "single", systemNumber: "1234567", birthDate: "1990-04-12", residenceStreet: "UL. TESTOWA 10/2", residencePostcode: "02-699", residenceCity: "WARSZAWA", newResidenceStreet: "UL. NOWA 5/7", newResidencePostcode: "00-001", newResidenceCity: "WARSZAWA", phone: "+48 500 600 700", deliveryAddress: "UL. NOWA 5/7, 00-001 WARSZAWA", justification: "Mieszkam poza ośrodkiem i samodzielnie pokrywam koszty pobytu." },
  },
  {
    id: "00000000-0000-4000-8000-000000000007", version: 1, procedureId: "IP-SOC-001", status: "review", eventText: "Pomoc dla małoletniego bez opieki", currentQuestion: 10, createdAt: "2026-08-12", updatedAt: "2026-08-12", sampleName: "IP-SOC-001-minor",
    answers: { fullName: "ANNA OPIEKUN", household: "minor", systemNumber: "1234567", birthDate: "1985-02-01", minorName: "OLENA КОВАЛЬ", minorSystemNumber: "7654321", minorBirthDate: "2012-05-03", residenceStreet: "UL. TESTOWA 10/2", residencePostcode: "02-699", residenceCity: "WARSZAWA", newResidenceStreet: "UL. NOWA 5/7", newResidencePostcode: "00-001", newResidenceCity: "WARSZAWA", phone: "+48 500 600 700", deliveryAddress: "UL. NOWA 5/7, 00-001 WARSZAWA", justification: "Małoletnia mieszka poza ośrodkiem i potrzebuje pomocy." },
  },
  {
    id: "00000000-0000-4000-8000-000000000003", version: 1, procedureId: "IP-DOC-001", status: "review", eventText: "TZTC wygasa", currentQuestion: 18, createdAt: "2026-08-12", updatedAt: "2026-08-12",
    answers: { familyName: "КОВАЛЬ", givenNames: "ОЛЕНА МАРІЯ", reason: "expired", fatherName: "ІВАН", motherName: "ГАННА", birthDate: "1990-04-12", birthCountry: "UKRAINA", birthPlace: "LWIW", citizenship: "UKRAIŃSKIE", addressTown: "WARSZAWA", addressStreet: "TESTOWA", houseNumber: "10", apartmentNumber: "2", postalCode: "02-699", children: "MARK КОВАЛЬ | 2012-05-03\nIRYNA КОВАЛЬ | 2016-09-18", reasonDetails: "UPŁYW TERMINU WAŻNOŚCI DOKUMENTU", previousTztc: "AB 1234567", previousIssueDate: "2025-08-12", previousExpiryDate: "2026-08-12", previousIssuer: "SZEF URZĘDU DO SPRAW CUDZOZIEMCÓW" },
  },
  {
    id: "00000000-0000-4000-8000-000000000004", version: 1, procedureId: "IP-PROC-001", status: "review", eventText: "Przeprowadziłam się", currentQuestion: 6, createdAt: "2026-08-12", updatedAt: "2026-08-12",
    answers: { fullName: "OLENA КОВАЛЬ", caseNumber: "DPU.123.2026", oldAddress: "UL. STARA 1, WARSZAWA", currentAddress: "UL. NOWA 5/7, WARSZAWA", moveDate: "2026-08-01", familyMembers: "MARK КОВАЛЬ" },
  },
];

for (const session of samples) {
  const template = lifeToLawPdfTemplate(session);
  const templateBytes = template ? await readFile(new URL(`../public${template.path}`, import.meta.url)) : undefined;
  const bytes = await createLifeToLawPdf(session, { fontBytes, templateBytes });
  const sampleName = session.sampleName ?? (session.procedureId === "IP-SOC-001" ? "IP-SOC-001-family" : session.procedureId);
  await writeFile(new URL(`${sampleName}.pdf`, output), bytes);
}

console.log(new URL("../tmp/pdfs/samples/", import.meta.url).pathname);
