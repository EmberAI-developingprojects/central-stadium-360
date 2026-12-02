import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { getOrder } from "../../data/store";
import type { OrderRecord } from "../../data/store";
import { LoadingState } from "../components/Skeleton";
import { EmptyState } from "../components/EmptyState";
import { EbarimtQR } from "../../components/EbarimtQR";
import { PageHeader, Section } from "../components/Form";
import { DetailList } from "../components/Stats";
import { dateText, timeText } from "../lib/dates";
import { ADMIN_BTN_CLS } from "../_adminStyles";

const money = (n: number | undefined): string =>
  (n || 0).toLocaleString("en-US") + "₮";

const when = (iso: string | undefined): string => {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : `${dateText(d)}, ${timeText(d)}`;
};

const STATUS_LABEL: Record<string, string> = {
  paid: "Төлөгдсөн",
  refunded: "Буцаагдсан",
};

function StatusBadge({ status }: { status: string }) {
  const isPaid = status === "paid";
  const cls = isPaid
    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
    : "bg-red-50 text-red-700 border-red-200";
  const dot = isPaid ? "bg-emerald-500" : "bg-red-500";
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border text-[12px] font-medium px-2 py-0.5 ${cls}`}
    >
      <span className={`inline-flex h-1.5 w-1.5 rounded-full ${dot}`} />
      {STATUS_LABEL[status] || status}
    </span>
  );
}

type LoadState = OrderRecord | null | undefined;

export default function OrderView() {
  const { code } = useParams<{ code: string }>();
  const [order, setOrder] = useState<LoadState>(undefined);

  useEffect(() => {
    if (!code) return;
    getOrder(code).then((o) => setOrder(o));
  }, [code]);

  if (order === undefined) return <LoadingState label="Захиалга уншиж байна…" />;
  if (!order) {
    return (
      <EmptyState
        variant="error"
        title="Захиалга олдсонгүй"
        description="Код буруу эсвэл захиалга устгагдсан байна."
        action={
          <Link to="/admin/orders" className={ADMIN_BTN_CLS}>
            Бүх захиалга
          </Link>
        }
      />
    );
  }

  const rows: [string, React.ReactNode][] = [
    ["Худалдан авагч", order.user || "—"],
    ["Огноо", when(order.purchasedAt)],
    ["Төлбөрийн хэлбэр", order.paymentName || order.payment || "—"],
    ["Тасалбарын тоо", `${order.qty} × ${money(order.unitPrice)}`],
    ["Нийт төлсөн", <strong key="t" className="text-[16px] font-semibold tabular-nums">{money(order.total)}</strong>],
  ];
  if (order.refundedAt) rows.push(["Мөнгө буцаасан", when(order.refundedAt)]);
  rows.push(["Захиалгын код", <code key="c" className="text-[13px]">{order.code}</code>]);

  return (
    <>
      <PageHeader title={order.title || "Захиалга"} backTo="/admin/orders" backLabel="360 борлуулалт" badges={<StatusBadge status={order.status} />} />
      <div className="flex max-w-[760px] flex-col gap-5">
        <Section title="Захиалга">
          <DetailList rows={rows} />
        </Section>
        {(order.ebarimtQrData || order.ebarimtLottery) && (
          <Section title="И-баримт">
            {order.ebarimtQrData ? (
              <EbarimtQR value={order.ebarimtQrData} lottery={order.ebarimtLottery} onLight />
            ) : (
              <DetailList rows={[["Сугалааны дугаар", order.ebarimtLottery]]} />
            )}
          </Section>
        )}
      </div>
    </>
  );
}
