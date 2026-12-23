import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  deleteUser,
  getUser,
  listOrders,
  setUserDisabled,
  setUserRole,
} from "../../data/store";
import type { OrderRecord, UserRecord, UserRole } from "../../data/store";
import { useConfirm } from "../components/ConfirmDialog";
import { useToast } from "../components/Toast";
import { LoadingState } from "../components/Skeleton";
import { EmptyState } from "../components/EmptyState";
import { PageHeader, Section } from "../components/Form";
import { DetailList } from "../components/Stats";
import { dateText } from "../lib/dates";
import { ROLE_HINT, ROLE_LABEL } from "../lib/roles";
import {
  ADMIN_BADGE_ADMIN_CLS,
  ADMIN_BADGE_CANCELLED_CLS,
  ADMIN_BADGE_CLS,
  ADMIN_BADGE_DISABLED_CLS,
  ADMIN_BADGE_PAID_CLS,
  ADMIN_BADGE_REFUNDED_CLS,
  ADMIN_BTN_CLS,
  ADMIN_BTN_DANGER_CLS,
} from "../_adminStyles";

const ORDER_STATUS_BADGE: Record<string, string> = {
  paid: `${ADMIN_BADGE_CLS} ${ADMIN_BADGE_PAID_CLS}`,
  refunded: `${ADMIN_BADGE_CLS} ${ADMIN_BADGE_REFUNDED_CLS}`,
  cancelled: `${ADMIN_BADGE_CLS} ${ADMIN_BADGE_CANCELLED_CLS}`,
};

const ORDER_STATUS_LABEL: Record<string, string> = {
  paid: "Төлөгдсөн",
  refunded: "Буцаагдсан",
  cancelled: "Цуцлагдсан",
};

const money = (n: number | undefined): string =>
  (n || 0).toLocaleString("en-US") + "₮";

type LoadState = UserRecord | null | undefined;

export default function UserView() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const toast = useToast();
  const [user, setUser] = useState<LoadState>(undefined);
  const [orders, setOrders] = useState<OrderRecord[]>([]);

  const load = () => {
    if (!id) return;
    getUser(id).then((u) => {
      setUser(u);
      if (u) {
        listOrders({ user: u.identifier }).then(setOrders);
      } else {
        setOrders([]);
      }
    });
  };

  useEffect(() => {
    load();
  }, [id]);

  if (user === undefined)
    return <LoadingState label="Хэрэглэгчийн мэдээлэл уншиж байна…" />;
  if (!user) {
    return (
      <EmptyState
        variant="error"
        title="Хэрэглэгч олдсонгүй"
        description="Устгагдсан эсвэл холбоос буруу байна."
        action={
          <Link to="/admin/users" className={ADMIN_BTN_CLS}>
            Бүх хэрэглэгч
          </Link>
        }
      />
    );
  }

  const who = user.fullname || user.identifier;

  const changeRole = async (next: UserRole) => {
    if (next === user.role) return;
    const ok = await confirm({
      title: `Эрхийг «${ROLE_LABEL[next]}» болгох уу?`,
      message: `«${who}»: ${ROLE_HINT[next]}`,
      confirmLabel: "Эрх солих",
      cancelLabel: "Болих",
      variant: next === "admin" ? "warning" : "default",
    });
    if (!ok) return;
    try {
      await setUserRole(user.id, next);
      toast.success(`Эрх «${ROLE_LABEL[next]}» боллоо.`);
      load();
    } catch (e) {
      toast.error(`Эрх сольж чадсангүй: ${(e as Error).message}`);
    }
  };

  const toggleDisabled = async () => {
    const next = !user.disabled;
    if (next) {
      const ok = await confirm({
        title: "Нэвтрэхийг хаах уу?",
        message:
          "Энэ хэрэглэгч сайтад нэвтэрч чадахгүй болно. Дараа нь буцааж нээж болно.",
        confirmLabel: "Нэвтрэхийг хаах",
        cancelLabel: "Болих",
        variant: "danger",
      });
      if (!ok) return;
    }
    try {
      await setUserDisabled(user.id, next);
      toast.success(
        next ? "Нэвтрэхийг хаалаа." : "Нэвтрэх эрхийг нээлээ.",
      );
      load();
    } catch (e) {
      toast.error((e as Error).message || "Хадгалж чадсангүй.");
    }
  };

  const onDelete = async () => {
    const ok = await confirm({
      title: "Хэрэглэгчийг устгах уу?",
      message: (
        <>
          <strong className="font-semibold text-zinc-900">«{who}»</strong> бүх
          захиалга, өгөгдлийн хамт устгагдана. Энэ үйлдлийг буцаах боломжгүй.
        </>
      ),
      confirmLabel: "Бүрмөсөн устгах",
      cancelLabel: "Болих",
      variant: "danger",
    });
    if (!ok) return;
    try {
      await deleteUser(user.id);
      toast.success(`«${who}» устгалаа.`);
      navigate("/admin/users");
    } catch (e) {
      toast.error((e as Error).message || "Устгах боломжгүй.");
    }
  };

  return (
    <>
      <PageHeader
        title={who}
        lead={user.fullname ? user.identifier : undefined}
        backTo="/admin/users"
        backLabel="Хэрэглэгч"
        badges={
          <>
            <span className={`${ADMIN_BADGE_CLS} ${user.role === "admin" ? ADMIN_BADGE_ADMIN_CLS : ""}`}>{ROLE_LABEL[user.role]}</span>
            {user.disabled && <span className={`${ADMIN_BADGE_CLS} ${ADMIN_BADGE_DISABLED_CLS}`}>Нэвтрэх хаалттай</span>}
          </>
        }
      />

      <div className="flex max-w-[860px] flex-col gap-5">
        <Section title="Эрх">
          <div role="radiogroup" aria-label="Эрх" className="flex flex-col">
            {(["user", "scanner", "sled", "admin"] as UserRole[]).map((r) => (
              <label key={r} className="flex cursor-pointer items-start gap-3 border-b border-[#eceef3] py-3 first:pt-0 last:border-b-0 last:pb-0">
                <input type="radio" name="role" className="mt-1 h-4 w-4 accent-[#2230C6]" checked={user.role === r} onChange={() => void changeRole(r)} />
                <span>
                  <span className="block text-[14px] font-medium text-zinc-900">{ROLE_LABEL[r]}</span>
                  <span className="block text-[13px] text-zinc-600">{ROLE_HINT[r]}</span>
                </span>
              </label>
            ))}
          </div>
        </Section>

        <Section title={`Захиалга (${orders.length})`}>
          {orders.length === 0 ? (
            <p className="m-0 text-[14px] text-zinc-600">Энэ хэрэглэгч тасалбар аваагүй байна.</p>
          ) : (
            <ul className="m-0 list-none p-0">
              {orders.map((o) => (
                <li key={o.code} className="border-b border-[#eceef3] last:border-b-0">
                  <Link to={`/admin/orders/${o.code}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3 text-zinc-900 no-underline hover:text-[#2230C6]">
                    <span className="min-w-0 flex-1 basis-[220px] text-[14px] font-medium">{o.title || "—"}</span>
                    <span className="text-[13.5px] tabular-nums text-zinc-600">{o.purchasedAt ? dateText(new Date(o.purchasedAt)) : ""}</span>
                    <span className="w-[90px] text-right text-[14px] tabular-nums">{money(o.total)}</span>
                    <span className={ORDER_STATUS_BADGE[o.status] || ADMIN_BADGE_CLS}>{ORDER_STATUS_LABEL[o.status] || o.status}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="Бүртгэл">
          <DetailList
            rows={[
              ["Нэр", user.fullname || "Оруулаагүй"],
              ["И-мэйл эсвэл утас", user.identifier],
              ["Бүртгүүлсэн", user.createdAt ? dateText(new Date(user.createdAt)) : "—"],
            ]}
          />
          <div className="flex flex-wrap gap-2.5 border-t border-[#eceef3] pt-5 max-[640px]:[&>*]:grow">
            <button type="button" className={ADMIN_BTN_CLS} onClick={toggleDisabled}>
              {user.disabled ? "Нэвтрэхийг нээх" : "Нэвтрэхийг хаах"}
            </button>
            <button type="button" className={`${ADMIN_BTN_CLS} ${ADMIN_BTN_DANGER_CLS}`} onClick={onDelete}>
              Хэрэглэгчийг устгах
            </button>
          </div>
        </Section>
      </div>
    </>
  );
}
