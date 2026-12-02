import { Link } from "react-router-dom";
import { PageHeader } from "../components/Form";

const CHOICES = [
  {
    to: "/admin/events/new/web",
    title: "Онлайн",
    text: "Сайт дээр гарна. Хүмүүс шууд эсвэл нөхөж үзэх тасалбар худалдаж авна.",
  },
  {
    to: "/admin/events/new/kiosk",
    title: "Киоск",
    text: "Цэнгэлдэх дээрх киоск дээр гарна. Хүмүүс хаалгаар орох тасалбар худалдаж авна.",
  },
  {
    to: "/admin/rink",
    title: "Мөсөн гулгуур",
    text: "Гутлын размер, гулгах хугацаа, үнийг тохируулж киоск дээр зарна.",
  },
];

export default function EventCreateChoose() {
  return (
    <>
      <PageHeader title="Юу нэмэх вэ?" backTo="/admin/events" backLabel="Арга хэмжээ" />
      <ul className="m-0 max-w-[720px] list-none rounded-xl border border-[#e6e8ee] bg-white p-0">
        {CHOICES.map((c) => (
          <li key={c.to} className="border-b border-[#eceef3] last:border-b-0">
            <Link
              to={c.to}
              className="group flex items-center gap-4 px-6 py-5 text-zinc-900 no-underline outline-none transition-colors hover:bg-[#f7f8ff] focus-visible:shadow-[inset_0_0_0_2px_#2230C6] max-[640px]:px-4"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-[16px] font-semibold group-hover:text-[#2230C6]">{c.title}</span>
                <span className="mt-1 block text-[14px] text-zinc-600">{c.text}</span>
              </span>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0 text-zinc-400 group-hover:text-[#2230C6]">
                <polyline points="9 18 15 12 9 6" />
              </svg>
            </Link>
          </li>
        ))}
      </ul>
      <p className="mt-4 max-w-[70ch] text-[13.5px] text-zinc-600">
        Нэг тоглолтыг онлайнаар ч, киоск дээр ч зарах бол хоёуланд нь тусад нь нэмнэ.
      </p>
    </>
  );
}
