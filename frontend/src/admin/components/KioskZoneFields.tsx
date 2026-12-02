import { newZoneDraft, type ZoneDraft } from "../lib/kiosk-zones";
import { ADMIN_BTN_CLS, ADMIN_BTN_DANGER_CLS, ADMIN_BTN_SM_CLS } from "../_adminStyles";
import { INPUT_CLS, NumberInput } from "./Form";

const ROW_CLS =
  "grid grid-cols-[minmax(0,1fr)_150px_130px_52px_86px] items-center gap-3 max-[760px]:grid-cols-2 max-[760px]:gap-x-3 max-[760px]:gap-y-2.5";
const SMALL_LABEL_CLS = "hidden max-[760px]:block mb-1 text-[12.5px] text-zinc-600";

export default function KioskZoneFields({
  value,
  onChange,
  disabled,
}: {
  value: ZoneDraft[];
  onChange: (next: ZoneDraft[]) => void;
  disabled?: boolean;
}) {
  const patch = (idx: number, p: Partial<ZoneDraft>) =>
    onChange(value.map((d, i) => (i === idx ? { ...d, ...p } : d)));
  const remove = (idx: number) => onChange(value.filter((_, i) => i !== idx));
  const add = () => onChange([...value, newZoneDraft(value.length)]);

  return (
    <div>
      {value.length > 0 && (
        <div className={`${ROW_CLS} border-b border-[#e6e8ee] pb-2 text-[12.5px] text-zinc-600 max-[760px]:hidden`} aria-hidden="true">
          <span>Төрлийн нэр</span>
          <span>Үнэ</span>
          <span>Зарах тоо</span>
          <span>Өнгө</span>
          <span />
        </div>
      )}
      {value.map((d, idx) => {
        const name = d.name.trim() || `${idx + 1}-р төрөл`;
        return (
          <div key={d.id || `new-${idx}`} className="border-b border-[#eceef3] py-3">
            <div className={ROW_CLS}>
              <div className="min-w-0 max-[760px]:col-span-2">
                <span className={SMALL_LABEL_CLS}>Төрлийн нэр</span>
                <input
                  type="text"
                  disabled={disabled}
                  value={d.name}
                  onChange={(e) => patch(idx, { name: e.target.value, nameEn: e.target.value })}
                  placeholder="Жишээ: VIP"
                  aria-label={`${idx + 1}-р төрлийн нэр`}
                  className={INPUT_CLS}
                />
              </div>
              <div className="min-w-0">
                <span className={SMALL_LABEL_CLS}>Үнэ</span>
                <NumberInput
                  aria-label={`${name}: үнэ`}
                  disabled={disabled}
                  value={d.price ? String(d.price) : ""}
                  onChange={(v) => patch(idx, { price: Number(v) || 0 })}
                  unit="₮"
                  placeholder="0"
                />
              </div>
              <div className="min-w-0">
                <span className={SMALL_LABEL_CLS}>Зарах тоо</span>
                <NumberInput
                  aria-label={`${name}: зарах тоо`}
                  disabled={disabled}
                  value={d.capacity ? String(d.capacity) : ""}
                  onChange={(v) => patch(idx, { capacity: Number(v) || 0 })}
                  placeholder="0"
                />
              </div>
              <div>
                <span className={SMALL_LABEL_CLS}>Өнгө</span>
                <input
                  type="color"
                  disabled={disabled}
                  value={d.color}
                  aria-label={`${name}: киоск дээрх өнгө`}
                  onChange={(e) => patch(idx, { color: e.target.value })}
                  className="block h-10 w-[52px] cursor-pointer rounded-md border border-[#d9dbe3] bg-white p-1"
                />
              </div>
              <div className="text-right max-[760px]:self-end">
                {d.sold > 0 ? (
                  <span className="text-[13px] tabular-nums text-zinc-600">{d.sold} зарсан</span>
                ) : (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => remove(idx)}
                    aria-label={`${name} төрлийг хасах`}
                    className={`${ADMIN_BTN_CLS} ${ADMIN_BTN_SM_CLS} ${ADMIN_BTN_DANGER_CLS}`}
                  >
                    Хасах
                  </button>
                )}
              </div>
            </div>
            {d.sold > 0 && d.capacity < d.sold && (
              <p className="m-0 mt-2 text-[12.5px] font-medium text-red-700" role="alert">
                Зарах тоо нь аль хэдийн зарсан {d.sold} ширхгээс бага байж болохгүй.
              </p>
            )}
          </div>
        );
      })}
      <button type="button" disabled={disabled} onClick={add} className={`${ADMIN_BTN_CLS} mt-4`}>
        Төрөл нэмэх
      </button>
      <p className="m-0 mt-3 text-[13px] text-zinc-600">
        Зарах тоо 0 бол тухайн төрөл киоск дээр гарахгүй. Үлдэгдлийг зөвхөн админ харна.
      </p>
    </div>
  );
}
