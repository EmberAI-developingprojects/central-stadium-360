import { useEffect, useMemo, useRef, useState } from "react";
import { Stats } from "../components/Stats";
import { Link } from "react-router-dom";
import {
  createUser,
  listOrders,
  listUsers,
} from "../../data/store";
import type { UserRecord, UserRole } from "../../data/store";
import { dateText } from "../lib/dates";
import { Modal, TextField, Field, INPUT_CLS } from "../components/Form";
import { ROLE_HINT, ROLE_LABEL } from "../lib/roles";
import { useToast } from "../components/Toast";
import { EmptyState } from "../components/EmptyState";
import {
  SkeletonStatGrid,
  SkeletonTable,
} from "../components/Skeleton";
import { useSearchHotkey } from "../hooks/useSearchHotkey";
import {
  ADMIN_BTN_CLS,
  ADMIN_BTN_PRIMARY_CLS,
  ADMIN_BTN_SM_CLS,
  ADMIN_DESKTOP_ONLY_CLS,
  ADMIN_FILTERS_CLS,
  ADMIN_LINK_CLS,
  ADMIN_MOBILE_ACTIONS_CLS,
  ADMIN_MOBILE_CARD_CLS,
  ADMIN_MOBILE_CARD_HEAD_CLS,
  ADMIN_MOBILE_LABEL_CLS,
  ADMIN_MOBILE_LIST_CLS,
  ADMIN_MOBILE_ROW_CLS,
  ADMIN_MOBILE_VALUE_CLS,
  ADMIN_PAGE_HEADER_CLS,
  ADMIN_TABLE_CLS,
  ADMIN_TABLE_WRAP_CLS,
} from "../_adminStyles";

type RoleFilter = "all" | "admin" | "scanner" | "sled" | "user" | "disabled";

export default function UsersList() {
  const toast = useToast();
  const [users, setUsers] = useState<UserRecord[] | null>(null);
  const [orderCounts, setOrderCounts] = useState<Record<string, number>>({});
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<RoleFilter>("all");
  const [showModal, setShowModal] = useState(false);
  const searchRef = useRef<HTMLInputElement | null>(null);
  useSearchHotkey(searchRef);

  const load = () => {
    Promise.all([listUsers(), listOrders()]).then(([all, orders]) => {
      setUsers(all);
      const counts: Record<string, number> = {};
      orders.forEach((o) => {
        counts[o.user] = (counts[o.user] || 0) + 1;
      });
      setOrderCounts(counts);
    });
  };

  useEffect(() => {
    load();
  }, []);

  const stats = useMemo(() => {
    const list = users || [];
    const admins = list.filter((u) => u.role === "admin").length;
    const disabled = list.filter((u) => u.disabled).length;
    const scanners = list.filter((u) => u.role === "scanner").length;
    return { total: list.length, admins, disabled, scanners };
  }, [users]);

  const filtered = (users || []).filter((u) => {
    if (filter === "admin" && u.role !== "admin") return false;
    if (filter === "scanner" && u.role !== "scanner") return false;
    if (filter === "sled" && u.role !== "sled") return false;
    if (filter === "user" && u.role !== "user") return false;
    if (filter === "disabled" && !u.disabled) return false;
    if (!q) return true;
    const needle = q.toLowerCase();
    return (
      (u.identifier || "").toLowerCase().includes(needle) ||
      (u.fullname || "").toLowerCase().includes(needle)
    );
  });

  return (
    <>
      <div className={ADMIN_PAGE_HEADER_CLS}>
        <div>
          <h2>Хэрэглэгч</h2>
          <p>Бүртгэлтэй хэрэглэгчид. Эрх солих бол хэрэглэгчийн нэр дээр дарна.</p>
        </div>
        <button
          type="button"
          className={`${ADMIN_BTN_CLS} ${ADMIN_BTN_PRIMARY_CLS}`}
          onClick={() => setShowModal(true)}
          style={{ gap: 6, flexShrink: 0 }}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <line x1="12" y1="5" x2="12" y2="19" />
            <line x1="5" y1="12" x2="19" y2="12" />
          </svg>
          Хэрэглэгч нэмэх
        </button>
      </div>

      {!users ? (
        <SkeletonStatGrid count={4} />
      ) : users.length > 0 ? (
        <Stats
          items={[
            { label: "Нийт хэрэглэгч", value: stats.total.toLocaleString("en-US") },
            { label: "Админ", value: String(stats.admins) },
            { label: "Шалгагч", value: String(stats.scanners) },
            { label: "Нэвтрэх хаалттай", value: String(stats.disabled), tone: stats.disabled > 0 ? "bad" : undefined },
          ]}
        />
      ) : null}

      <div className={ADMIN_FILTERS_CLS}>
        <div className="relative">
          <svg
            className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="11" cy="11" r="8" />
            <line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
          <input
            ref={searchRef}
            type="search"
            placeholder="Нэр, утас, и-мэйлээр хайх"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="!pl-9"
          />
          {q && (
            <button
              type="button"
              onClick={() => setQ("")}
              aria-label="Хайлт цэвэрлэх"
              className="absolute right-2 top-1/2 -translate-y-1/2 inline-flex h-6 w-6 items-center justify-center rounded text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100"
            >
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          )}
        </div>
        <div className="inline-flex bg-white border border-[#e4e4e7] rounded-md p-0.5 gap-0.5 max-[640px]:flex-wrap max-[640px]:[&>button]:grow max-[640px]:[&>button]:min-h-[40px]">
          {(
            [
              ["all", "Бүгд"],
              ["admin", "Админ"],
              ["scanner", "Шалгагч"],
              ["sled", "Чарганы ажилтан"],
              ["user", "Хэрэглэгч"],
              ["disabled", "Нэвтрэх хаалттай"],
            ] as Array<[RoleFilter, string]>
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`px-3 h-8 rounded text-[12.5px] font-medium transition-colors ${
                filter === key
                  ? "bg-[#E4E7FA] text-[#1A26A0]"
                  : "text-zinc-600 hover:text-zinc-900"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        {users && users.length > 0 && (
          <span className="text-[12px] text-zinc-500 ml-auto">
            Нийт{" "}
            <strong className="font-semibold text-zinc-900">
              {filtered.length}
            </strong>
            {(q || filter !== "all") && ` / ${users.length}`}
          </span>
        )}
      </div>

      {!users ? (
        <SkeletonTable columns={5} rows={6} />
      ) : filtered.length === 0 ? (
        q || filter !== "all" ? (
          <EmptyState
            variant="search"
            title="Хэрэглэгч олдсонгүй"
            description="Хайлт болон шүүлтүүрээ тохируулна уу."
            action={
              <button
                type="button"
                className={ADMIN_BTN_CLS}
                onClick={() => {
                  setQ("");
                  setFilter("all");
                }}
              >
                Шүүлтүүр арилгах
              </button>
            }
          />
        ) : (
          <EmptyState
            title="Хэрэглэгч алга"
            description="Эхний хэрэглэгчээ нэмэхийн тулд «Хэрэглэгч нэмэх» товч дээр дарна уу."
            action={
              <button
                type="button"
                className={`${ADMIN_BTN_CLS} ${ADMIN_BTN_PRIMARY_CLS}`}
                onClick={() => setShowModal(true)}
              >
                + Хэрэглэгч нэмэх
              </button>
            }
          />
        )
      ) : (
        <>
          <div className={`${ADMIN_TABLE_WRAP_CLS} ${ADMIN_DESKTOP_ONLY_CLS}`}>
            <table className={ADMIN_TABLE_CLS}>
              <thead>
                <tr>
                  <th>Нэр</th>
                  <th>Эрх</th>
                  <th style={{ textAlign: "center" }}>Захиалга</th>
                  <th>Бүртгүүлсэн</th>
                  <th style={{ width: 1 }} />
                </tr>
              </thead>
              <tbody>
                {filtered.map((u) => {
                  const display = u.fullname || u.identifier;
                  const initial = (u.fullname || u.identifier || "?")
                    .trim()
                    .charAt(0)
                    .toUpperCase();
                  const isAdmin = u.role === "admin";
                  const orderCount = orderCounts[u.identifier] || 0;
                  return (
                    <tr key={u.id} className="group">
                      <td>
                        <div className="flex items-center gap-3 min-w-0">
                          <span
                            className={`shrink-0 inline-flex h-9 w-9 items-center justify-center rounded-full text-[13px] font-semibold ring-1 ring-inset ${
                              isAdmin
                                ? "bg-gradient-to-br from-violet-100 to-violet-50 text-violet-700 ring-violet-200"
                                : "bg-gradient-to-br from-zinc-200 to-zinc-100 text-zinc-700 ring-zinc-200"
                            }`}
                            aria-hidden="true"
                          >
                            {initial}
                          </span>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 min-w-0">
                              <Link
                                to={`/admin/users/${u.id}`}
                                className={`${ADMIN_LINK_CLS} truncate`}
                              >
                                {display}
                              </Link>
                              {u.disabled && (
                                <span className="inline-flex items-center gap-1 shrink-0 rounded-full bg-red-50 border border-red-200 text-red-700 text-[10.5px] font-semibold px-1.5 py-0.5 leading-none">
                                  <svg
                                    width="9"
                                    height="9"
                                    viewBox="0 0 24 24"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="2.5"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    aria-hidden="true"
                                  >
                                    <circle cx="12" cy="12" r="10" />
                                    <line
                                      x1="4.93"
                                      y1="4.93"
                                      x2="19.07"
                                      y2="19.07"
                                    />
                                  </svg>
                                  Нэвтрэх хаалттай
                                </span>
                              )}
                            </div>
                            <div className="text-[11.5px] text-zinc-500 mt-0.5 truncate">
                              {u.identifier}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td>
                        {isAdmin ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-violet-50 text-violet-700 border border-violet-200 text-[11px] font-semibold px-2 py-0.5">
                            <svg
                              width="10"
                              height="10"
                              viewBox="0 0 24 24"
                              fill="currentColor"
                              aria-hidden="true"
                            >
                              <path d="M12 2l3 7h7l-5.5 4 2 8L12 17l-6.5 4 2-8L2 9h7z" />
                            </svg>
                            Админ
                          </span>
                        ) : u.role === "scanner" || u.role === "sled" ? (
                          <span className="inline-flex items-center rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[11px] font-semibold px-2 py-0.5">
                            {ROLE_LABEL[u.role]}
                          </span>
                        ) : (
                          <span className="inline-flex items-center rounded-full bg-zinc-100 text-zinc-600 border border-zinc-200 text-[11px] font-medium px-2 py-0.5">
                            Хэрэглэгч
                          </span>
                        )}
                      </td>
                      <td className="tabular-nums text-center">
                        {orderCount > 0 ? (
                          <span className="inline-flex items-center justify-center min-w-[28px] h-6 rounded-full bg-zinc-100 text-zinc-900 text-[12px] font-semibold px-2">
                            {orderCount}
                          </span>
                        ) : (
                          <span className="text-zinc-400">0</span>
                        )}
                      </td>
                      <td className="text-zinc-500 tabular-nums">
                        {u.createdAt ? dateText(new Date(u.createdAt)) : "—"}
                      </td>
                      <td>
                        <Link to={`/admin/users/${u.id}`} className={`${ADMIN_BTN_CLS} ${ADMIN_BTN_SM_CLS}`} aria-label={`${display}: эрх ба мэдээлэл`}>
                          Нээх
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className={ADMIN_MOBILE_LIST_CLS}>
            {filtered.map((u) => {
              const display = u.fullname || u.identifier;
              const isAdmin = u.role === "admin";
              const orderCount = orderCounts[u.identifier] || 0;
              return (
                <div key={u.id} className={ADMIN_MOBILE_CARD_CLS}>
                  <div className={ADMIN_MOBILE_CARD_HEAD_CLS}>
                    <Link to={`/admin/users/${u.id}`} className={ADMIN_LINK_CLS}>
                      {display}
                    </Link>
                    {isAdmin ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-violet-50 text-violet-700 border border-violet-200 text-[11px] font-semibold px-2 py-0.5">
                        <svg
                          width="10"
                          height="10"
                          viewBox="0 0 24 24"
                          fill="currentColor"
                          aria-hidden="true"
                        >
                          <path d="M12 2l3 7h7l-5.5 4 2 8L12 17l-6.5 4 2-8L2 9h7z" />
                        </svg>
                        Админ
                      </span>
                    ) : u.role === "scanner" || u.role === "sled" ? (
                      <span className="inline-flex items-center rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[11px] font-semibold px-2 py-0.5">
                        {ROLE_LABEL[u.role]}
                      </span>
                    ) : (
                      <span className="inline-flex items-center rounded-full bg-zinc-100 text-zinc-600 border border-zinc-200 text-[11px] font-medium px-2 py-0.5">
                        Хэрэглэгч
                      </span>
                    )}
                  </div>
                  <div className={ADMIN_MOBILE_ROW_CLS}>
                    <span className={ADMIN_MOBILE_LABEL_CLS}>И-мэйл, утас</span>
                    <span className={ADMIN_MOBILE_VALUE_CLS}>{u.identifier}</span>
                  </div>
                  <div className={ADMIN_MOBILE_ROW_CLS}>
                    <span className={ADMIN_MOBILE_LABEL_CLS}>Захиалга</span>
                    <span className={`${ADMIN_MOBILE_VALUE_CLS} tabular-nums`}>
                      {orderCount}
                    </span>
                  </div>
                  <div className={ADMIN_MOBILE_ROW_CLS}>
                    <span className={ADMIN_MOBILE_LABEL_CLS}>Бүртгүүлсэн</span>
                    <span className={`${ADMIN_MOBILE_VALUE_CLS} tabular-nums`}>
                      {u.createdAt ? dateText(new Date(u.createdAt)) : "—"}
                    </span>
                  </div>
                  <div className={ADMIN_MOBILE_ROW_CLS}>
                    <span className={ADMIN_MOBILE_LABEL_CLS}>Төлөв</span>
                    <span className={ADMIN_MOBILE_VALUE_CLS}>
                      {u.disabled ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-red-50 border border-red-200 text-red-700 text-[10.5px] font-semibold px-1.5 py-0.5 leading-none">
                          <svg
                            width="9"
                            height="9"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2.5"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                          >
                            <circle cx="12" cy="12" r="10" />
                            <line x1="4.93" y1="4.93" x2="19.07" y2="19.07" />
                          </svg>
                          Нэвтрэх хаалттай
                        </span>
                      ) : (
                        "Идэвхтэй"
                      )}
                    </span>
                  </div>
                  <div className={ADMIN_MOBILE_ACTIONS_CLS}>
                    <Link to={`/admin/users/${u.id}`} className={`${ADMIN_BTN_CLS} ${ADMIN_BTN_SM_CLS}`}>
                      Нээх
                    </Link>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {showModal && (
        <AddUserModal
          onClose={() => setShowModal(false)}
          onCreated={(name) => {
            setShowModal(false);
            toast.success(`«${name}» хэрэглэгч амжилттай нэмэгдлээ.`);
            load();
          }}
        />
      )}
    </>
  );
}

function AddUserModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (name: string) => void;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [role, setRole] = useState<UserRole>("user");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setErr("И-мэйл хаяг буруу байна.");
    if (password.length < 6) return setErr("Нууц үг дор хаяж 6 тэмдэгт байна.");
    setSaving(true);
    setErr(null);
    try {
      await createUser({ email: email.trim(), password, full_name: fullName, role });
      onCreated(fullName || email);
    } catch (ex) {
      setErr(`Нэмж чадсангүй: ${(ex as Error).message || "дахин оролдоно уу."}`);
      setSaving(false);
    }
  };

  return (
    <Modal
      title="Хэрэглэгч нэмэх"
      width={480}
      busy={saving}
      onClose={onClose}
      footer={
        <>
          <button type="button" className={ADMIN_BTN_CLS} onClick={onClose} disabled={saving}>
            Болих
          </button>
          <button type="submit" form="add-user" className={`${ADMIN_BTN_CLS} ${ADMIN_BTN_PRIMARY_CLS}`} disabled={saving}>
            {saving ? "Нэмж байна…" : "Хэрэглэгч нэмэх"}
          </button>
        </>
      }
    >
      <form id="add-user" onSubmit={onSubmit} className="flex flex-col gap-5">
        <TextField label="Нэр" value={fullName} onChange={setFullName} autoComplete="off" />
        <TextField label="И-мэйл" required type="email" inputMode="email" autoComplete="off" value={email} onChange={setEmail} />
        <TextField label="Нууц үг" required type="password" autoComplete="new-password" value={password} onChange={setPassword} hint="Дор хаяж 6 тэмдэгт. Энэ хүнд өөрөө дамжуулна." />
        <Field label="Эрх" hint={ROLE_HINT[role]}>
          {(a) => (
            <select {...a} className={INPUT_CLS} value={role} onChange={(e) => setRole(e.target.value as UserRole)}>
              {(["user", "scanner", "sled", "admin"] as UserRole[]).map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABEL[r]}
                </option>
              ))}
            </select>
          )}
        </Field>
        {err && (
          <p className="m-0 text-[13.5px] font-medium text-red-700" role="alert">
            {err}
          </p>
        )}
      </form>
    </Modal>
  );
}

