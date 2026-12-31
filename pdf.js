// The Business Expense report as a letter-size landscape PDF for taxes, like the app's
// BusinessReportPDF. Written out by hand, since browsers can't make a PDF file on their own: one
// page of text in Helvetica, which every PDF reader has, and a few lines.

import { formatDate, plainMoney } from "./ui.js";

const page = { width: 792, height: 612, margin: 36 };

/// How wide Helvetica's characters are, in thousandths of the text size, from the space to "~".
const widths = {
  regular: [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, ...Array(10).fill(556), 278, 278, 584, 584, 584, 556, 1015,
    667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333,
    556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584],
  bold: [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, ...Array(10).fill(556), 333, 333, 584, 584, 584, 611, 975,
    722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333,
    556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584],
};

/// Text in the PDF's own character set; anything it doesn't have becomes a question mark.
const special = { "—": "\x97", "–": "\x96", "’": "\x92", "‘": "\x91", "“": "\x93", "”": "\x94", "…": "\x85", "•": "\x95" };
const encoded = (text) => [...text].map((c) => special[c] ?? (c >= " " && c <= "~" || (c >= "\xa1" && c <= "\xff") ? c : "?")).join("");
const measure = (text, size, weight = "regular") => ([...encoded(text)].reduce((sum, c) => sum + (widths[weight][c.charCodeAt(0) - 32] ?? (c === "\x97" ? 1000 : 556)), 0) * size) / 1000;

function wrapped(text, size, width) {
  const lines = [""];
  for (const word of text.split(" ")) {
    const longer = lines.at(-1) ? `${lines.at(-1)} ${word}` : word;
    if (lines.at(-1) && measure(longer, size) > width) lines.push(word); else lines[lines.length - 1] = longer;
  }
  return lines;
}

/// The report's page, as drawing commands. Positions count from the top left.
function drawing(report, now) {
  const commands = [];
  const text = (string, x, y, size, weight = "regular") =>
    commands.push(`BT /${weight === "bold" ? "F2" : "F1"} ${size.toFixed(2)} Tf ${x.toFixed(2)} ${(page.height - y).toFixed(2)} Td (${encoded(string).replace(/[\\()]/g, "\\$&")}) Tj ET`);
  const line = (y) => commands.push(`0.6 G 0.5 w ${page.margin} ${(page.height - y).toFixed(2)} m ${page.width - page.margin} ${(page.height - y).toFixed(2)} l S`);
  const room = page.width - page.margin * 2;

  let y = page.margin + 14;
  text(`Business Expense Tracking — ${report.year}`, page.margin, y, 16, "bold");
  y += 18;
  const share = `Home office: ${(report.homeOfficePercent * 100).toFixed(4)}%${report.payees.length ? ` of ${report.payees.join(", ")}` : ""}`;
  for (const part of wrapped(share, 9, room)) { text(part, page.margin, y, 9); y += 12; }
  y += 8;

  const sum = (payee) => report.months.reduce((total, m) => total + (m.bills.get(payee) ?? 0), 0);
  const amounts = (r) => [r.billsTotalCents, r.homeOfficeCents, r.businessExpenseCents, r.totalExpensesCents, r.businessIncomeCents, r.netCents].map(plainMoney);
  const header = ["Month", ...report.payees, "Bills", "Home Office", "Bus. Expense", "Total Exp.", "Bus. Income", "Monthly", "Running"];
  const months = report.months.map((m) => [formatDate(m.date, { month: "short" }), ...report.payees.map((p) => plainMoney(m.bills.get(p) ?? 0)), ...amounts(m), plainMoney(m.runningTotalCents)]);
  const total = ["Total", ...report.payees.map((p) => plainMoney(sum(p))), ...amounts(report), ""];

  // As big as fits, up to a size that reads well.
  const gap = 1.2;
  const columns = header.map((title, i) => Math.max(measure(title, 1, "bold"), measure(total[i], 1, "bold"), ...months.map((row) => measure(row[i], 1))));
  const size = Math.min(9, room / (columns.reduce((a, b) => a + b, 0) + gap * (columns.length - 1)));
  const spacing = (room - columns.reduce((a, b) => a + b, 0) * size) / (columns.length - 1);
  const rowHeight = Math.max(size * 2, 14);
  const row = (cells, weight) => {
    let x = page.margin;
    cells.forEach((cell, i) => {
      const width = columns[i] * size;
      text(cell, i ? x + width - measure(cell, size, weight) : x, y, size, weight);
      x += width + spacing;
    });
    y += rowHeight;
  };
  const rule = () => { line(y - rowHeight + size * 0.6); y += size * 0.6; };
  row(header, "bold");
  rule();
  for (const month of months) row(month);
  rule();
  row(total, "bold");
  text(`Generated ${now.toLocaleString("en-US", { dateStyle: "long", timeStyle: "short" })} by Account Registry`, page.margin, page.height - page.margin, 7);
  return commands.join("\n");
}

/// The PDF file's bytes.
export function businessPDF(report, now = new Date()) {
  const content = drawing(report, now);
  const font = (name) => `<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${page.width} ${page.height}] /Contents 4 0 R /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> >>`,
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    font("Helvetica"), font("Helvetica-Bold"),
    `<< /Title (Business Expense ${report.year}) /Producer (Account Registry) >>`,
  ];
  let file = "%PDF-1.4\n";
  const starts = objects.map((object, i) => { const start = file.length; file += `${i + 1} 0 obj\n${object}\nendobj\n`; return start; });
  const table = file.length;
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${starts.map((start) => `${String(start).padStart(10, "0")} 00000 n \n`).join("")}`
    + `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 7 0 R >>\nstartxref\n${table}\n%%EOF\n`;
  return Uint8Array.from(file, (c) => c.charCodeAt(0));
}
