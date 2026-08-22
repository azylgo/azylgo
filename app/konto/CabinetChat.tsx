"use client";

import { FormEvent, useState } from "react";
import type { CabinetMessage } from "../../db/cabinet-chat";
import type { V118Locale } from "../../lib/v118-locale";
import styles from "./Cabinet.module.css";

type ChatCopy = {
  eyebrow: string; title: string; saved: string; assistant: string; you: string; empty: string;
  checking: string; failed: string; message: string; placeholder: string; addDocument: string; send: string; boundary: string;
};

const copy: Record<V118Locale, ChatCopy> = {
  pl: { eyebrow: "Rozmowa z AzylGo", title: "Powiedz po prostu, co się stało", saved: "Rozmowa jest zapisywana", assistant: "AzylGo", you: "Ty", empty: "Napisz własnymi słowami. Możesz zacząć od: „Dostałem pismo”, „Nie dostałem pieniędzy” albo „Kończy mi się dokument”. Nie musisz znać nazwy formularza.", checking: "Sprawdzam, jaki powinien być następny krok…", failed: "Nie udało się wysłać wiadomości. Spróbuj ponownie.", message: "Wiadomość", placeholder: "Napisz, co się wydarzyło…", addDocument: "Dodaj dokument", send: "Wyślij", boundary: "AzylGo niczego nie wysyła do urzędu automatycznie. Poważne pisma i projekty wymagają sprawdzenia przez człowieka." },
  ru: { eyebrow: "Разговор с AzylGo", title: "Просто расскажите, что произошло", saved: "Разговор сохраняется", assistant: "AzylGo", you: "Вы", empty: "Напишите своими словами. Например: «Я получил письмо», «Мне не выплатили деньги» или «Срок документа заканчивается». Название бланка знать не нужно.", checking: "Проверяю, каким должен быть следующий шаг…", failed: "Не удалось отправить сообщение. Попробуйте ещё раз.", message: "Сообщение", placeholder: "Напишите, что произошло…", addDocument: "Добавить документ", send: "Отправить", boundary: "AzylGo ничего не отправляет в государственные органы автоматически. Серьёзные письма и черновики проверяет человек." },
  uk: { eyebrow: "Розмова з AzylGo", title: "Просто розкажіть, що сталося", saved: "Розмова зберігається", assistant: "AzylGo", you: "Ви", empty: "Напишіть своїми словами. Наприклад: «Я отримав лист», «Мені не виплатили гроші» або «Строк документа закінчується». Назву бланка знати не потрібно.", checking: "Перевіряю, яким має бути наступний крок…", failed: "Не вдалося надіслати повідомлення. Спробуйте ще раз.", message: "Повідомлення", placeholder: "Напишіть, що сталося…", addDocument: "Додати документ", send: "Надіслати", boundary: "AzylGo нічого не надсилає до органів автоматично. Серйозні листи й чернетки перевіряє людина." },
  ar: { eyebrow: "محادثة مع AzylGo", title: "أخبرنا ببساطة بما حدث", saved: "يتم حفظ المحادثة", assistant: "AzylGo", you: "أنت", empty: "اكتب بكلماتك. يمكنك البدء مثلًا: «وصلتني رسالة» أو «لم أتلق المال» أو «ستنتهي صلاحية وثيقتي». لا تحتاج إلى اسم النموذج.", checking: "أتحقق من الخطوة التالية المناسبة…", failed: "تعذر إرسال الرسالة. حاول مرة أخرى.", message: "الرسالة", placeholder: "اكتب ما حدث…", addDocument: "إضافة مستند", send: "إرسال", boundary: "لا يرسل AzylGo أي شيء إلى الجهات الحكومية تلقائيًا. الرسائل المهمة والمسودات تحتاج إلى مراجعة شخص." },
  fa: { eyebrow: "گفتگو با AzylGo", title: "به‌سادگی بگویید چه اتفاقی افتاده", saved: "گفتگو ذخیره می‌شود", assistant: "AzylGo", you: "شما", empty: "با زبان خودتان بنویسید. مثلاً: «نامه گرفتم»، «پولم را نگرفتم» یا «اعتبار مدرکم تمام می‌شود». نام فورم لازم نیست.", checking: "گام بعدی مناسب را بررسی می‌کنم…", failed: "پیام فرستاده نشد. دوباره تلاش کنید.", message: "پیام", placeholder: "بنویسید چه اتفاقی افتاده…", addDocument: "افزودن مدرک", send: "ارسال", boundary: "AzylGo هیچ چیزی را خودکار به اداره نمی‌فرستد. نامه‌های مهم و پیش‌نویس‌ها باید توسط یک شخص بررسی شوند." },
  ps: { eyebrow: "له AzylGo سره خبرې", title: "په ساده ډول ووایاست څه پېښ شوي", saved: "خبرې خوندي کېږي", assistant: "AzylGo", you: "تاسو", empty: "په خپلو ټکو ولیکئ. لکه: «لیک مې ترلاسه کړ»، «پیسې مې وانه خیستې» یا «د سند نېټه مې ختمېږي». د فورم نوم ته اړتیا نشته.", checking: "مناسب بل ګام ګورم…", failed: "پیغام ونه لېږل شو. بیا هڅه وکړئ.", message: "پیغام", placeholder: "ولیکئ څه پېښ شوي…", addDocument: "سند زیات کړئ", send: "لېږل", boundary: "AzylGo هېڅ شی ادارې ته په خپله نه لېږي. مهم لیکونه او مسودې د انسان کتنې ته اړتیا لري." },
  ur: { eyebrow: "AzylGo سے گفتگو", title: "سادہ الفاظ میں بتائیں کیا ہوا", saved: "گفتگو محفوظ کی جا رہی ہے", assistant: "AzylGo", you: "آپ", empty: "اپنے الفاظ میں لکھیں۔ مثال کے طور پر: «مجھے خط ملا»، «مجھے رقم نہیں ملی» یا «میری دستاویز ختم ہونے والی ہے»۔ فارم کا نام جاننا ضروری نہیں۔", checking: "میں مناسب اگلا قدم دیکھ رہا ہوں…", failed: "پیغام نہیں بھیجا جا سکا۔ دوبارہ کوشش کریں۔", message: "پیغام", placeholder: "لکھیں کیا ہوا…", addDocument: "دستاویز شامل کریں", send: "بھیجیں", boundary: "AzylGo سرکاری ادارے کو خودکار طور پر کچھ نہیں بھیجتا۔ اہم خطوط اور مسودوں کو انسان کی جانچ درکار ہے۔" },
};

export default function CabinetChat({ initialMessages, locale = "pl" }: { initialMessages: CabinetMessage[]; locale?: V118Locale }) {
  const c = copy[locale];
  const [messages, setMessages] = useState(initialMessages);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    const content = value.trim();
    if (!content || busy) return;
    const optimistic: CabinetMessage = { id: `local-${Date.now()}`, role: "user", content, createdAt: new Date().toISOString() };
    setMessages((current) => [...current, optimistic]);
    setValue("");
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/portal/assistant", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: content }) });
      const data = await response.json() as { messages?: CabinetMessage[] };
      if (!response.ok || !data.messages) throw new Error(c.failed);
      setMessages(data.messages);
    } catch {
      setMessages((current) => current.filter((item) => item.id !== optimistic.id));
      setValue(content);
      setError(c.failed);
    } finally {
      setBusy(false);
    }
  }

  return <section className={`${styles.surface} ${styles.chatSurface}`} aria-labelledby="cabinet-chat-title" aria-busy={busy}>
    <header className={styles.chatHeader}><div><p>{c.eyebrow}</p><h1 id="cabinet-chat-title">{c.title}</h1></div><span>{c.saved}</span></header>
    <div className={styles.messageList} aria-live="polite" aria-relevant="additions">
      {messages.length === 0 && <div className={styles.assistantMessage}><strong>{c.assistant}</strong><p>{c.empty}</p></div>}
      {messages.map((message) => <article className={message.role === "user" ? styles.userMessage : styles.assistantMessage} key={message.id}><strong>{message.role === "user" ? c.you : c.assistant}</strong><p dir="auto">{message.content}</p></article>)}
      {busy && <div className={styles.assistantMessage} role="status"><strong>{c.assistant}</strong><p>{c.checking}</p></div>}
    </div>
    {error && <p className={styles.chatError} role="alert">{error}</p>}
    <form className={styles.composer} onSubmit={submit}>
      <label htmlFor="cabinet-message">{c.message}</label>
      <textarea id="cabinet-message" dir="auto" value={value} onChange={(event) => setValue(event.target.value)} maxLength={4000} rows={2} placeholder={c.placeholder} disabled={busy} />
      <div><a href="/konto?view=documents">{c.addDocument}</a><button type="submit" disabled={busy || !value.trim()}>{c.send}</button></div>
    </form>
    <p className={styles.chatBoundary}>{c.boundary}</p>
  </section>;
}
