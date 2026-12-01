import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";

import { api } from "../lib/api";
import { AppShell, Button } from "../components/ui";
import AttendanceTrendChart from "../components/AttendanceTrendChart";

/* KEEN palette */
const CYAN = "#19D3F3";
const DEEP = "#0AA9D4";
const INK = "#0F2230";

const money = (n) => `PKR ${Number(n || 0).toLocaleString()}`;

function Card({ title, to, right, children, className = "" }) {
  return (
    <section
      className={`min-w-0 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm ${className}`}
    >
      {(title || right) && (
        <header className="mb-4 flex items-start justify-between gap-3">
          <h3 className="text-sm font-bold text-slate-500">{to ? <Link to={to} className="hover:text-cyan-700 hover:underline">{title}</Link> : title}</h3>
          {right}
        </header>
      )}
      {children}
    </section>
  );
}

function Pill({ tone = "slate", children }) {
  const tones = {
    green: "bg-emerald-50 text-emerald-700",
    amber: "bg-amber-50 text-amber-700",
    red: "bg-rose-50 text-rose-700",
    cyan: "bg-cyan-50 text-cyan-700",
    slate: "bg-slate-100 text-slate-600",
  };
  return (
    <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${tones[tone]}`}>
      {children}
    </span>
  );
}

const feeTone = (s) =>
  ({ paid: "green", pending: "amber", overdue: "red" }[String(s).toLowerCase()] || "slate");

function smoothPath(pts) {
  if (pts.length < 2) return "";
  let d = `M ${pts[0][0]} ${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i - 1] || pts[i];
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[i + 1];
    const [x3, y3] = pts[i + 2] || pts[i + 1];
    const t = 0.2;
    d += ` C ${x1 + (x2 - x0) * t} ${y1 + (y2 - y0) * t}, ${x2 - (x3 - x1) * t} ${y2 - (y3 - y1) * t}, ${x2} ${y2}`;
  }
  return d;
}

function EnrollmentChart({ data }) {
  const W = 320, H = 110, PAD = 8;
  const { line, area, last, labels } = useMemo(() => {
    const vals = data.map((d) => d.count);
    const min = Math.min(...vals), max = Math.max(...vals);
    const span = max - min || 1;
    const pts = data.map((d, i) => [
      PAD + (i * (W - PAD * 2)) / Math.max(data.length - 1, 1),
      PAD + (H - PAD * 2) * (1 - (d.count - min) / span),
    ]);
    const l = smoothPath(pts);
    return {
      line: l,
      area: pts.length > 1 ? `${l} L ${pts.at(-1)[0]} ${H} L ${pts[0][0]} ${H} Z` : "",
      last: pts.at(-1),
      labels: data.map((d) => d.month),
    };
  }, [data]);

  if (data.length < 2) return <p className="text-sm text-slate-400">Not enough data yet.</p>;

  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-28 w-full" role="img" aria-label="Enrollment trend">
        <defs>
          <linearGradient id="enrollFill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={CYAN} stopOpacity="0.35" />
            <stop offset="100%" stopColor={CYAN} stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={area} fill="url(#enrollFill)" />
        <path d={line} fill="none" stroke={DEEP} strokeWidth="2.5" strokeLinecap="round" />
        <circle cx={last[0]} cy={last[1]} r="4.5" fill="#fff" stroke={DEEP} strokeWidth="2.5" />
      </svg>
      <div className="mt-1 flex justify-between text-[11px] font-medium text-slate-400">
        {labels.map((m) => (
          <span key={m}>{m}</span>
        ))}
      </div>
    </div>
  );
}

function Gauge({ pct }) {
  const v = Math.max(0, Math.min(100, pct));
  return (
    <div className="relative mx-auto w-44">
      <svg viewBox="0 0 180 100" className="w-full" role="img" aria-label={`Attendance ${v}%`}>
        <path d="M 20 90 A 70 70 0 0 1 160 90" fill="none" stroke="#E5EAEC" strokeWidth="14" strokeLinecap="round" />
        <path
          d="M 20 90 A 70 70 0 0 1 160 90"
          pathLength="100"
          fill="none"
          stroke={DEEP}
          strokeWidth="14"
          strokeLinecap="round"
          strokeDasharray={`${v} 100`}
        />
      </svg>
      <div className="absolute inset-x-0 bottom-0 text-center text-3xl font-extrabold" style={{ color: INK }}>
        {v}%
      </div>
    </div>
  );
}

function FeeBar({ pct, goal }) {
  return (
    <div>
      <div className="text-4xl font-extrabold" style={{ color: INK }}>{pct}%</div>
      <div className="relative mt-4 h-2.5 rounded-full bg-slate-100">
        <div className="h-full rounded-full" style={{ width: `${pct}%`, background: `linear-gradient(90deg, ${CYAN}, ${DEEP})` }} />
        <div className="absolute -top-1 w-0.5 bg-slate-400" style={{ left: `${goal}%`, height: 18 }} title={`Goal ${goal}%`} />
      </div>
      <div className="mt-2 flex justify-between text-xs font-medium text-slate-400">
        <span>Goal: {goal}%</span>
        <span>{pct}% received</span>
      </div>
    </div>
  );
}

function Donut({ pending, done }) {
  const total = pending + done;
  const R = 42;
  const C = 2 * Math.PI * R;
  const doneLen = total ? (done / total) * C : 0;
  const pendLen = total ? (pending / total) * C : 0;
  const pct = total ? Math.round((done * 100) / total) : 0;
  return (
    <div className="flex flex-col items-center gap-4">
      <div className="relative h-32 w-32">
        <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90" role="img" aria-label={`${done} of ${total} tasks completed`}>
          <circle cx="50" cy="50" r={R} fill="none" stroke="#E5EAEC" strokeWidth="12" />
          {done > 0 && (
            <circle cx="50" cy="50" r={R} fill="none" stroke={CYAN} strokeWidth="12"
              strokeDasharray={`${doneLen} ${C}`} />
          )}
          {pending > 0 && (
            <circle cx="50" cy="50" r={R} fill="none" stroke="#F59E0B" strokeWidth="12"
              strokeDasharray={`${pendLen} ${C}`} strokeDashoffset={-doneLen} />
          )}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-2xl font-extrabold" style={{ color: INK }}>{pct}%</span>
          <span className="text-[11px] font-medium text-slate-400">completed</span>
        </div>
      </div>
      <div className="grid w-full grid-cols-2 gap-2">
        <div className="rounded-lg bg-slate-50 px-3 py-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-500">
            <span className="h-2 w-2 rounded-full" style={{ background: CYAN }} />Completed
          </div>
          <div className="mt-0.5 text-lg font-extrabold" style={{ color: INK }}>{done}</div>
        </div>
        <div className="rounded-lg bg-slate-50 px-3 py-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-500">
            <span className="h-2 w-2 rounded-full bg-amber-500" />Pending
          </div>
          <div className="mt-0.5 text-lg font-extrabold" style={{ color: INK }}>{pending}</div>
        </div>
      </div>
    </div>
  );
}
function FinanceSection({ f, onMonth }) {
  const nowMonth = new Date().toLocaleDateString("en-CA").slice(0, 7);
  const net = Number(f.net || 0);
  const loss = f.is_loss;
  const maxBar = Math.max(1, ...f.months.map((m) => Math.max(m.income, m.expenses)));
  const tile = (label, value, tone, hint) => (
    <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
      <div className="text-xs font-semibold text-slate-400">{label}</div>
      <div className={`whitespace-nowrap text-xl font-extrabold ${tone}`}>{value}</div>
      {hint && <div className="text-xs text-slate-400">{hint}</div>}
    </div>
  );
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
        <span className="text-sm font-semibold text-slate-600">Showing: {f.month_label}</span>
        <input type="month" value={f.month} max={nowMonth}
          onChange={(e) => e.target.value && onMonth(e.target.value)}
          className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm" aria-label="Choose month" />
        {!f.is_current_month && (
          <button type="button" onClick={() => onMonth("")} className="rounded-lg bg-slate-100 px-3 py-1.5 text-sm font-semibold text-slate-700">This month</button>
        )}
        <Link to={`/fees?tab=history&month=${f.month}`} className="ml-auto text-sm font-semibold text-cyan-700 hover:underline">
          All fee details of {f.month_label} &rarr;
        </Link>
      </div>
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-7">
        {tile(`Income (${f.month_label})`, money(f.income), "text-emerald-600", `Fees ${money(f.fee_income)} + other ${money(f.other_income)}`)}
        <Link to="/collections" className="rounded-xl border border-slate-200 bg-white px-4 py-3 transition hover:border-cyan-300 hover:shadow-md">
          <div className="text-xs font-semibold text-slate-400">Other collections</div>
          <div className="whitespace-nowrap text-xl font-extrabold text-emerald-600">{money(f.other_income)}</div>
          <div className="truncate text-xs text-slate-400">{(f.other_by_category || []).map((c) => c.label).join(", ") || "Sheets, notes, books..."}</div>
        </Link>
        {tile("Expenses", money(f.expenses), "text-slate-800", "Rent, bills, other")}
        <div className={`rounded-xl border px-4 py-3 ${loss ? "border-rose-200 bg-rose-50" : "border-emerald-200 bg-emerald-50"}`}>
          <div className="text-xs font-semibold text-slate-500">{loss ? "Loss" : "Profit"}</div>
          <div className={`whitespace-nowrap text-xl font-extrabold ${loss ? "text-rose-600" : "text-emerald-600"}`}>{money(Math.abs(net))}</div>
          <div className="text-xs text-slate-500">Income minus expenses</div>
        </div>
        {tile("Pending fees", money(f.pending_total), "text-amber-600", `${f.pending_students} student(s), as of today`)}
        {tile("Overdue", money(f.overdue_total), "text-rose-600", "Past the 10th, as of today")}
        {tile("Collection rate", `${f.collection_rate}%`, "text-slate-800", `${money(f.collected_of_billed)} of ${money(f.billed_this_month)}`)}
      </div>
      <div className="grid gap-5 xl:grid-cols-3">
        <Card title="Income vs expenses (6 months)" className="xl:col-span-2">
          <div className="flex h-56 items-end gap-3">
            {f.months.map((m) => (
              <div key={m.month} className="flex flex-1 flex-col items-center gap-1" title={`${m.month}: income ${money(m.income)}, expenses ${money(m.expenses)}`}>
                <div className="flex h-48 w-full items-end justify-center gap-1">
                  <div className="w-1/3 rounded-t bg-emerald-500" style={{ height: `${(m.income / maxBar) * 100}%` }} />
                  <div className="w-1/3 rounded-t bg-slate-400" style={{ height: `${(m.expenses / maxBar) * 100}%` }} />
                </div>
                <span className={`text-[11px] font-semibold ${m.net < 0 ? "text-rose-500" : "text-slate-400"}`}>{m.month}</span>
              </div>
            ))}
          </div>
          <div className="mt-2 flex gap-4 text-xs text-slate-500">
            <span><i className="mr-1 inline-block h-2 w-2 rounded-full bg-emerald-500" />Income (fees + collections)</span>
            <span><i className="mr-1 inline-block h-2 w-2 rounded-full bg-slate-400" />Expenses</span>
            <span>Monthly salaries: {money(f.salaries_monthly)} · New admissions this month: {f.new_admissions}</span>
          </div>
        </Card>
        <Card title="Top defaulters" to="/fees?tab=pending" right={<Link to="/fees?tab=pending" className="text-xs font-bold text-cyan-700">Pending fees</Link>}>
          {f.top_defaulters.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-400">No pending fees. 🎉</p>
          ) : (
            <ul className="divide-y divide-slate-100 text-sm">
              {f.top_defaulters.map((d) => (
                <li key={d.student} className="flex items-center justify-between py-2">
                  <div>
                    <div className="font-semibold text-slate-700">{d.student}</div>
                    <div className="text-xs text-slate-400">{d.class_label}</div>
                  </div>
                  <span className="font-bold text-rose-600">{money(d.outstanding)}</span>
                </li>
              ))}
            </ul>
          )}
          {f.expense_categories.length > 0 && (
            <div className="mt-4 border-t border-slate-100 pt-3 text-xs text-slate-500">
              <div className="mb-1 font-semibold text-slate-400">Expenses this month</div>
              {f.expense_categories.map((c) => (
                <div key={c.category} className="flex justify-between"><span>{c.category}</span><span>{money(c.amount)}</span></div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

export default function AdminDashboard() {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [month, setMonth] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [summary, pending, roster, inquiriesRaw] = await Promise.all([
        api.dashboardSummary(month),
        api.pendingStudents(),
        api.listStudentRoster(),
        api.listInquiries(),
      ]);
      const asList = (x) => (Array.isArray(x) ? x : x?.results ?? []);
      summary.counts.students = asList(roster).length;
      summary.counts.pending_signups = asList(pending).length;
      const todayStr = new Date().toISOString().slice(0, 10);
      const leads = asList(inquiriesRaw);
      summary.todayInquiries = leads.filter((i) => (i.created_at || "").slice(0, 10) === todayStr);
      // Everything still being followed up, newest first (not only today's).
      summary.openInquiries = leads
        .filter((i) => !["enrolled", "dropped"].includes(i.status))
        .sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
      setData(summary);
    } catch (e) {
      setError(e.message || "Could not load the dashboard.");
    } finally {
      setLoading(false);
    }
  }, [month]);

  useEffect(() => { load(); }, [load]);

  if (error)
    return (
      <AppShell title="Admin dashboard"><div>
        <p className="mb-3 font-semibold text-rose-600">{error}</p>
        <button onClick={load} className="rounded-lg bg-slate-800 px-4 py-2 text-sm font-semibold text-white">
          Try again
        </button>
      </div></AppShell>
    );
  if (!data) return <AppShell title="Admin dashboard"><p className="text-slate-500">Loading dashboard...</p></AppShell>;

  const { counts, enrollment, attendance, fees, homework_pending, teachers, todayInquiries = [], openInquiries = [] } = data;
  const tasks = data.tasks || { pending: 0, done: 0 };
  const growth =
    enrollment.length > 1 && enrollment[0].count > 0
      ? Math.round(((enrollment.at(-1).count - enrollment[0].count) / enrollment[0].count) * 100)
      : null;

  const miniStats = [
    ["Students", counts.students, "/hod/students"],
    ["Teachers", counts.teachers, "/hod/teachers/new"],
    ["Classes", counts.classes, "/academics/classes"],
    ["Subjects", counts.subjects, "/academics/subjects"],
    ["Exams", counts.exams, "/exams"],
    ["Pending signups", counts.pending_signups, "/hod/students"],
    ["Open inquiries", openInquiries.length, "/inquiries"],
  ];

  return (
    <AppShell
      title="Welcome to KEEN EVENING COACHING"
      subtitle="Admin dashboard: overview of income, attendance, fees and inquiries."
      action={
        <Button variant="quiet" onClick={load} disabled={loading}>
          {loading ? "Refreshing..." : "Refresh"}
        </Button>
      }
    >
    <div className="space-y-6">
      {data.finance && <FinanceSection f={data.finance} onMonth={setMonth} />}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-7">
        {miniStats.map(([label, value, to]) => (
          <Link key={label} to={to} className="rounded-xl border border-slate-200 bg-white px-4 py-3 transition hover:border-cyan-300 hover:shadow-md">
            <div className="text-xs font-semibold text-slate-400">{label}</div>
            <div className="text-2xl font-extrabold" style={{ color: label === "Pending signups" && value > 0 ? DEEP : INK }}>
              {value}
            </div>
          </Link>
        ))}
      </div>

      <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-4">
        <Card
          title="Enrollment trend" to="/hod/students"
          right={growth !== null && <Pill tone={growth >= 0 ? "cyan" : "red"}>{growth >= 0 ? "+" : ""}{growth}%</Pill>}
        >
          <EnrollmentChart data={enrollment} />
        </Card>


        <Card title="Attendance today">
          <AttendanceTrendChart />
        </Card>

        <Card title="Fee collection" to="/fees">
          <FeeBar pct={fees.collected_pct} goal={fees.goal_pct} />
        </Card>

        <Card title="Tasks" to="/teacher/tasks">
          <Donut pending={tasks.pending} done={tasks.done} />
        </Card>

        <Card
          title="Inquiries" to="/inquiries"
          right={<Pill tone={openInquiries.length > 0 ? "cyan" : "slate"}>{openInquiries.length} open{todayInquiries.length ? ` · ${todayInquiries.length} today` : ""}</Pill>}
        >
          {openInquiries.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-400">No open inquiries.</p>
          ) : (
            <ul className="divide-y divide-slate-100 text-sm">
              {openInquiries.slice(0, 6).map((i) => (
                <li key={i.id} className="flex items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-slate-700">{i.student_name}</div>
                    <div className="truncate text-xs text-slate-400">
                      {i.intended_class}{i.guardian_phone ? " · " + i.guardian_phone : ""}{i.follow_up_date ? " · follow-up " + i.follow_up_date : ""}
                    </div>
                  </div>
                  <Pill tone={i.status === "enrolled" ? "green" : i.status === "dropped" ? "red" : "cyan"}>
                    {i.status.replace("_", " ")}
                  </Pill>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div className="grid gap-5 xl:grid-cols-2">
        <Card
          title="Teacher overview" to="/hod/teachers/new"
          right={
            <Link to="/hod/teachers/new" className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-50">View all</Link>
          }
        >
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="text-xs font-semibold text-slate-400">
                <th className="pb-2">Name</th><th className="pb-2">Subject</th><th className="pb-2 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {teachers.length === 0 && (
                <tr><td colSpan={3} className="py-6 text-center text-slate-400">No teachers added yet.</td></tr>
              )}
              {teachers.map((t) => (
                <tr key={t.id}>
                  <td className="py-3">
                    <div className="flex items-center gap-3">
                      <span className="grid h-8 w-8 place-items-center rounded-full bg-slate-800 text-xs font-bold text-cyan-300">
                        {t.name.split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase()}
                      </span>
                      <span className="font-semibold text-slate-700">{t.name}</span>
                    </div>
                  </td>
                 <td className="py-3 text-slate-500">
  {t.subject_specialization || "—"}
</td>
                  <td className="py-3 text-right"><Pill tone={t.active ? "green" : "slate"}>{t.active ? "active" : "inactive"}</Pill></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>

        <Card
          title="Fee collection details" to="/fees"
          right={
            <Link to="/fees" className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-50">
              View all
            </Link>
          }
        >
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="text-xs font-semibold text-slate-400">
                <th className="pb-2">Student</th><th className="pb-2">Due date</th><th className="pb-2">Amount</th><th className="pb-2 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {fees.recent.length === 0 && (
                <tr><td colSpan={4} className="py-6 text-center text-slate-400">No fee challans yet.</td></tr>
              )}
              {fees.recent.map((f) => (
                <tr key={f.id}>
                  <td className="py-3 font-semibold text-slate-700">{f.student}</td>
                  <td className="py-3 text-slate-500">{f.due_date}</td>
                  <td className="py-3 font-semibold text-slate-700">{money(f.amount)}</td>
                  <td className="py-3 text-right"><Pill tone={feeTone(f.status)}>{f.status}</Pill></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>
    </div></AppShell>
  );
}
