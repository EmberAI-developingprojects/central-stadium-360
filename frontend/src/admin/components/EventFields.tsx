import DatePicker from "./DatePicker";
import KioskZoneFields from "./KioskZoneFields";
import { Columns, Disclosure, Field, ImageField, INPUT_CLS, NumberField, NumberInput, Section, TextArea, TextField } from "./Form";
import type { EventDraft, EventErrors } from "../lib/event-draft";
import type { ZoneDraft } from "../lib/kiosk-zones";

const ONLINE_TICKETS: {
  key: "priceStandard" | "priceMulti3" | "priceMulti5";
  name: string;
  what: string;
  fallback: string;
}[] = [
  { key: "priceStandard", name: "Энгийн", what: "1 төхөөрөмжөөр шууд үзнэ", fallback: "9,900" },
  { key: "priceMulti3", name: "3 хэрэглэгчийн", what: "3 төхөөрөмжөөр шууд үзнэ", fallback: "14,900" },
  { key: "priceMulti5", name: "5 хэрэглэгчийн", what: "5 төхөөрөмжөөр шууд болон нөхөж үзнэ", fallback: "19,900" },
];

function When({
  label,
  required,
  date,
  time,
  onDate,
  onTime,
  dateError,
  timeError,
}: {
  label: string;
  required?: boolean;
  date: string;
  time: string;
  onDate: (v: string) => void;
  onTime: (v: string) => void;
  dateError?: string;
  timeError?: string;
}) {
  return (
    <Columns>
      <Field label={`${label} өдөр`} required={required} error={dateError}>
        {(a) => <DatePicker id={a.id} value={date} onChange={onDate} placeholder="Өдөр сонгох" allowPast />}
      </Field>
      <Field label={`${label} цаг`} required={required} error={timeError}>
        {(a) => <input {...a} type="time" className={INPUT_CLS} value={time} onChange={(e) => onTime(e.target.value)} />}
      </Field>
    </Columns>
  );
}

export default function EventFields({
  draft,
  errors,
  onChange,
  web,
  kiosk,
  zones,
  onZones,
  disabled,
}: {
  draft: EventDraft;
  errors: EventErrors;
  onChange: (p: Partial<EventDraft>) => void;
  web: boolean;
  kiosk: boolean;
  zones: ZoneDraft[];
  onZones: (z: ZoneDraft[]) => void;
  disabled?: boolean;
}) {
  const hasEnglish = !!(draft.titleEn || draft.descEn);
  return (
    <div className="flex flex-col gap-5">
      <Section title="Нэр, тайлбар">
        <TextField
          label="Арга хэмжээний нэр"
          required
          value={draft.title}
          onChange={(title) => onChange({ title })}
          error={errors.title}
          maxLength={120}
          placeholder="Жишээ: Үндэсний их баяр наадам"
        />
        <TextArea
          label="Тайлбар"
          value={draft.desc}
          onChange={(desc) => onChange({ desc })}
          maxLength={600}
          rows={4}
          hint="Худалдан авагчид арга хэмжээний хуудсан дээр уншина."
        />
        <ImageField label="Нүүр зураг" hint="Хэвтээ зураг (16:9) хамгийн тохиромжтой." value={draft.image} onChange={(image) => onChange({ image })} disabled={disabled} />
        <Disclosure title="Англи орчуулга" note={hasEnglish ? "бөглөсөн" : "заавал биш"} defaultOpen={hasEnglish}>
          <TextField label="Нэр, англиар" value={draft.titleEn} onChange={(titleEn) => onChange({ titleEn })} maxLength={120} />
          <TextArea label="Тайлбар, англиар" value={draft.descEn} onChange={(descEn) => onChange({ descEn })} maxLength={600} rows={4} />
        </Disclosure>
      </Section>

      <Section
        title="Хэзээ болох"
        hint={web ? "Дуусах цагаас хойш шууд дамжуулалт хаагдаж, нөхөж үзэх хугацаа эхэлнэ." : undefined}
      >
        <When
          label="Эхлэх"
          required
          date={draft.startDate}
          time={draft.startTime}
          onDate={(startDate) =>
            onChange({ startDate, ...(web && (!draft.endDate || draft.endDate === draft.startDate) && draft.endTime ? { endDate: startDate } : {}) })
          }
          onTime={(startTime) => onChange({ startTime })}
          dateError={errors.startDate}
          timeError={errors.startTime}
        />
        {web && (
          <When
            label="Дуусах"
            date={draft.endDate}
            time={draft.endTime}
            onDate={(endDate) => onChange({ endDate })}
            onTime={(endTime) => onChange({ endTime, ...(!draft.endDate ? { endDate: draft.startDate } : {}) })}
            dateError={errors.endDate}
            timeError={errors.endTime}
          />
        )}
      </Section>

      {web && (
        <Section title="Онлайн тасалбарын үнэ" hint="Хоосон орхивол саарлаар харагдаж буй үнээр зарна.">
          <div className="flex flex-col">
            {ONLINE_TICKETS.map((t) => (
              <div
                key={t.key}
                className="grid grid-cols-[minmax(0,1fr)_220px] items-center gap-4 border-b border-[#eceef3] py-3 first:pt-0 last:border-b-0 last:pb-0 max-[560px]:grid-cols-1 max-[560px]:gap-2"
              >
                <div className="min-w-0">
                  <div className="text-[14px] font-medium text-zinc-900">{t.name}</div>
                  <div className="text-[13px] text-zinc-600">{t.what}</div>
                </div>
                <NumberInput
                  aria-label={`${t.name} тасалбарын үнэ`}
                  value={draft[t.key]}
                  onChange={(v) => onChange({ [t.key]: v })}
                  unit="₮"
                  placeholder={t.fallback}
                />
              </div>
            ))}
          </div>
        </Section>
      )}

      {web && (
        <Section title="Нөхөж үзэх">
          <Columns>
            <NumberField
              label="Хэдэн хоног нөхөж үзэх боломжтой"
              value={draft.replayDays}
              onChange={(replayDays) => onChange({ replayDays })}
              unit="хоног"
              placeholder="0"
              error={errors.replayDays}
              hint="Дуусах цагаас хойш тоолно."
            />
            <NumberField
              label="Зөвхөн нөхөж үзэх тасалбарын үнэ"
              value={draft.replayPrice}
              onChange={(replayPrice) => onChange({ replayPrice })}
              unit="₮"
              placeholder="0"
              hint="Тоглолт дууссаны дараа худалдаж авахад."
            />
          </Columns>
        </Section>
      )}

      {kiosk && (
        <Section title="Киоск дээр зарах тасалбар" hint="Төрөл бүрийн нэр, үнэ, хэдэн ширхэг зарахаа оруулна.">
          {errors.zones && (
            <p data-field-error="" className="m-0 text-[13px] font-medium text-red-700" role="alert">
              {errors.zones}
            </p>
          )}
          <KioskZoneFields value={zones} onChange={onZones} disabled={disabled} />
        </Section>
      )}
    </div>
  );
}
