export type Stat = { label: string; value: string; sub?: string; tone?: "good" | "bad" };

/** One quiet strip of figures above a list. */
export function Stats({ items }: { items: Stat[] }) {
  return (
    <dl
      className="m-0 mb-5 flex flex-wrap gap-px overflow-hidden rounded-xl border border-[#e6e8ee] bg-[#e6e8ee]"
    >
      {items.map((s) => (
        <div key={s.label} className="min-w-0 flex-1 basis-[150px] bg-white px-5 py-4 max-[640px]:px-4 max-[640px]:py-3.5">
          <dt className="text-[13px] text-zinc-600">{s.label}</dt>
          <dd
            className={`m-0 mt-1 text-[22px] font-semibold leading-tight tracking-[-0.02em] tabular-nums [overflow-wrap:anywhere] ${
              s.tone === "bad" ? "text-red-700" : s.tone === "good" ? "text-emerald-700" : "text-zinc-900"
            }`}
          >
            {s.value}
          </dd>
          {s.sub && <dd className="m-0 mt-0.5 text-[12.5px] text-zinc-600">{s.sub}</dd>}
        </div>
      ))}
    </dl>
  );
}

export function DetailList({ rows }: { rows: [label: string, value: React.ReactNode][] }) {
  return (
    <dl className="m-0">
      {rows.map(([label, value]) => (
        <div key={label} className="grid grid-cols-[200px_minmax(0,1fr)] gap-4 border-b border-[#eceef3] py-3 first:pt-0 last:border-b-0 last:pb-0 max-[560px]:grid-cols-1 max-[560px]:gap-0.5">
          <dt className="text-[13.5px] text-zinc-600">{label}</dt>
          <dd className="m-0 text-[14px] text-zinc-900 [overflow-wrap:anywhere]">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
