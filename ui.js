// Building blocks for pages: elements, amounts, icons, and cards in the app's style.

/// Builds an element: el("p", { className: "muted" }, "Text", child…). Text is always set as
/// text, never as HTML, since payees and notes come from the data.
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (key.startsWith("on")) node.addEventListener(key.slice(2).toLowerCase(), value);
    // Some properties can only be read (an input's list, for one); those are set as attributes.
    else if (key in node && isWritable(node, key)) node[key] = value;
    else node.setAttribute(key, value);
  }
  for (const child of children.flat()) {
    if (child == null || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

/// Whether a property of an element can be assigned (it has a setter or is a plain value).
function isWritable(node, key) {
  for (let proto = node; proto; proto = Object.getPrototypeOf(proto)) {
    const descriptor = Object.getOwnPropertyDescriptor(proto, key);
    if (descriptor) return Boolean(descriptor.set) || descriptor.writable === true;
  }
  return true;
}

const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const wholeCurrency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const compactCurrency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 });

/// How amounts read, from Settings (style.js sets it).
export const amountStyle = { showsCents: true, usesParentheses: false, isHidden: false };
const covered = "$•••";

/// "$1,234.56", or "-$1,234.56" for negatives (the app's Money.format), following Settings.
export function money(cents, { whole = !amountStyle.showsCents } = {}) {
  if (amountStyle.isHidden) return covered;
  const text = (whole ? wholeCurrency : currency).format(Math.abs(cents) / 100);
  return cents >= 0 ? text : amountStyle.usesParentheses ? `(${text})` : `-${text}`;
}

/// For registers, which always show cents.
export const exactMoney = (cents) => money(cents, { whole: false });

/// For typing and searching: always cents and a minus sign, and never covered.
export const plainMoney = (cents) => `${cents < 0 ? "-" : ""}${currency.format(Math.abs(cents) / 100)}`;

export const compactMoney = (cents) => (amountStyle.isHidden ? covered : compactCurrency.format(cents / 100));

/// An amount, red when negative like the app's AmountText.
export function amount(cents, className = "", format = money) {
  return el("span", { className: `amount ${cents < 0 ? "negative" : ""} ${className}`.trim() }, format(cents));
}

export const exactAmount = (cents, className) => amount(cents, className, exactMoney);

/// Saves text or bytes as a file in the browser's downloads.
export function download(name, content, type = "text/csv") {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = el("a", { href: url, download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export const formatDate = (date, options) => date.toLocaleDateString("en-US", options);
export const shortDate = (date) => formatDate(date, { month: "short", day: "numeric", year: "numeric" });

// MARK: Icons
//
// Simple line icons standing in for the app's SF Symbols, drawn on a 24-point grid.

const paths = {
  dashboard: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  list: "M4 5h16v14H4zM8 9h8M8 12h8M8 15h5",
  cash: "M3 7h18v10H3zM12 9.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5M6 10v4M18 10v4",
  savings: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M14.5 9.5c-.4-1-1.4-1.5-2.5-1.5-1.5 0-2.5.8-2.5 2s1 1.6 2.5 2 2.5.8 2.5 2-1 2-2.5 2c-1.2 0-2.2-.6-2.6-1.6M12 6.5v1.5M12 16v1.5",
  credit: "M3 6h18v12H3zM3 10h18M6.5 14.5h4",
  investments: "M3 17l5-5 4 3 8-8M15 7h5v5",
  loans: "M4 11l8-7 8 7M6 9.5V20h12V9.5M10 20v-5h4v5",
  car: "M5 16V11l2-5h10l2 5v5M5 16h14M5 16v2M19 16v2M5 11h14M8 13.5h.01M16 13.5h.01",
  percent: "M19 5L5 19M7 5a2 2 0 1 0 0 4a2 2 0 1 0 0-4M17 15a2 2 0 1 0 0 4a2 2 0 1 0 0-4",
  repeat: "M4 11V9a3 3 0 0 1 3-3h12M16 3l3 3-3 3M20 13v2a3 3 0 0 1-3 3H5M8 21l-3-3 3-3",
  gift: "M4 10h16v4H4zM5 14h14v7H5zM12 10v11M12 10c-2-4-6-4-6-1.5S10 10 12 10c2 0 6 1 6-1.5S14 6 12 10",
  heart: "M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.5-7 10-7 10z",
  star: "M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z",
  alert: "M12 4L2.5 20h19zM12 10v4.5M12 17.2v.01",
  chart: "M5 20V10M10 20V4M15 20v-7M20 20v-11",
  trend: "M3 17l5-5 4 3 8-8M15 7h5v5",
  check: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M8 12.5l2.8 2.8L16.5 9.5",
  circle: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18",
  flagged: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M12 7.5v5.5M12 16.2v.01",
  clock: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M12 7.5V12l3 2",
  transfer: "M4 8h14M15 5l3 3-3 3M20 16H6M9 13l-3 3 3 3",
  chevron: "M6 9l6 6 6-6",
  search: "M10.5 4a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13M15.5 15.5L20 20",
  signOut: "M14 4h5v16h-5M10 8l-4 4 4 4M6 12h11",
  bolt: "M13 3L5 13.5h6L10 21l8-10.5h-6z",
  food: "M7 3v7a2 2 0 0 0 4 0V3M9 10v11M16 21V3c-2 1-3 4-3 8h3",
  tag: "M3.5 12.5V4.5a1 1 0 0 1 1-1h8l8 8-9 9zM8 8h.01",
  bag: "M5 8h14l-1 12H6zM9 8V6a3 3 0 0 1 6 0v2",
  shield: "M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z",
  play: "M4 5h16v12H4zM10.5 8.5v5l4-2.5zM9 20h6",
  briefcase: "M4 8h16v11H4zM9 8V5h6v3M4 13h16",
  cap: "M2.5 9.5L12 5l9.5 4.5L12 14zM6.5 11.5V16c3 2 8 2 11 0v-4.5",
  shirt: "M8 4l-5 3 2 4 2-1v10h10V10l2 1 2-4-5-3c0 1.5-1.5 3-4 3S8 5.5 8 4",
  bell: "M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20.5a2 2 0 0 0 4 0",
  bellSlash: "M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20.5a2 2 0 0 0 4 0M4 4l16 16",
  estimated: "M20 12a8 8 0 1 1-2.3-5.6M20 4v4.5h-4.5",
  calendar: "M4 6h16v14H4zM4 10h16M8 3.5v4M16 3.5v4",
  target: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M12 7a5 5 0 1 0 0 10a5 5 0 1 0 0-10M12 11a1 1 0 1 0 0 2a1 1 0 1 0 0-2",
  pie: "M12 3v9h9M12 3a9 9 0 1 0 9 9",
  gear: "M10.2 5.3L10.5 2.9L13.5 2.9L13.8 5.3L15.5 6.0L17.3 4.5L19.5 6.7L18.0 8.6L18.7 10.2L21.1 10.5L21.1 13.5L18.7 13.8L18.0 15.4L19.5 17.3L17.3 19.5L15.5 18.0L13.8 18.7L13.5 21.1L10.5 21.1L10.2 18.7L8.6 18.0L6.7 19.5L4.5 17.3L6.0 15.4L5.3 13.8L2.9 13.5L2.9 10.5L5.3 10.2L6.0 8.6L4.5 6.7L6.7 4.5L8.5 6.0zM12 9.2a2.8 2.8 0 1 0 0 5.6a2.8 2.8 0 1 0 0-5.6",
  eyeSlash: "M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 9.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5M4 4l16 16",
  contrast: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M12 3v18M15 5.5v13M18 8v8",
  palette: "M12 3a9 9 0 1 0 0 18c1.5 0 2-1 1.5-2.2-.6-1.4.3-2.8 2-2.8H18a3 3 0 0 0 3-3.5C20.5 7 16.5 3 12 3M7.5 11.5h.01M10.5 7.5h.01M15 7.5h.01",
  gradient: "M4 5h16v14H4zM4 9.5h16M4 13h16M4 16h16",
  more: "M5.5 12h.01M12 12h.01M18.5 12h.01",
  airplane: "M10.5 20l1.5-6-6 1.5-1.5 2.5H3l1-4-1-4h1.5L6 12.500l6 1.500-1.500-10H12l4 10h3.500a1.500 1.500 0 0 1 0 3H16l-4 6z",
  medical: "M4 8h16v12H4zM9 8V5h6v3M12 11v6M9 14h6",
  tools: "M14.5 6.500a4 4 0 0 0-5 5L4 17a2.100 2.100 0 0 0 3 3l5.500-5.500a4 4 0 0 0 5-5L15 12l-3-3z",
  paw: "M12 12c-2.500 0-5 2.500-5 5 0 1.500 1 2.500 2.500 2.500 1 0 1.500-.5 2.500-.5s1.500.5 2.500.5c1.500 0 2.500-1 2.500-2.500 0-2.500-2.500-5-5-5M5.500 10v1.500M9.500 5.500V8M14.500 5.500V8M18.500 10v1.500",
  umbrella: "M4 12a8.500 8.500 0 0 1 16 0zM12 3.500V18a2 2 0 0 1-4 0",
  bank: "M3.500 9L12 4l8.500 5zM5.500 9v8M10 9v8M14 9v8M18.500 9v8M3.500 20h17",
  barAxis: "M4 4v16h16M8.5 16v-4M12.5 16V8M16.5 16v-6",
};

export function icon(name, className = "icon") {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", className);
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", paths[name] ?? paths.circle);
  svg.append(path);
  return svg;
}

/// A white icon on a rounded square of the given color (the app's IconBadge).
export function badge(name, color, size = 28) {
  return el("span", { className: "badge", style: `--badge: ${color}; --size: ${size}px` }, icon(name));
}

// MARK: Colors for each area and account type (the app's Feature and AccountGroup colors)

export const colors = {
  accent: "var(--accent)",
  accounts: "var(--green)",
  allTransactions: "var(--indigo)",
  liabilities: "var(--orange)",
  recurring: "var(--teal)",
  forecast: "var(--blue)",
  goals: "var(--mint)",
  budget: "var(--purple)",
  business: "var(--brown)",
  events: "var(--pink)",
  insights: "var(--indigo)",
  trends: "var(--red)",
  alert: "var(--red)",
  cash: "var(--green)",
  credit: "var(--orange)",
  investments: "var(--indigo)",
  loans: "var(--brown)",
};

export const kindIcons = {
  checking: "cash", savings: "savings", credit: "credit", investment: "investments",
  mortgage: "loans", autoLoan: "car", loan: "percent",
};

/// A card with a badge, title, and optional action, tinted with its color (DashboardCard).
export function card({ title, iconName, color, action, className = "" }, ...content) {
  return el("section", { className: `card ${className}`.trim(), style: `--tint: ${color}` },
    el("header", { className: "card-header" },
      badge(iconName, color),
      el("h3", {}, title),
      action ? el("button", { type: "button", className: "link", onClick: action.onClick }, action.title) : null),
    ...content);
}

/// A small labeled number (the app's StatTile).
export function stat(label, cents) {
  return el("div", { className: "stat" }, el("div", { className: "stat-label" }, label), amount(cents, "stat-value"));
}

// MARK: Category groups (the app's CategoryStyle)

const categoryStyles = {
  auto: ["car", "var(--blue)"], bills: ["bolt", "var(--teal)"], business: ["briefcase", "var(--brown)"],
  clothes: ["shirt", "var(--pink)"], education: ["cap", "var(--indigo)"], entertainment: ["star", "var(--purple)"],
  fee: ["alert", "var(--gray)"], food: ["food", "var(--orange)"], gifts: ["gift", "var(--red)"],
  "health & fitness": ["heart", "var(--pink)"], household: ["loans", "var(--cyan)"], home: ["loans", "var(--cyan)"],
  health: ["heart", "var(--pink)"], shopping: ["bag", "var(--purple)"], utilities: ["bolt", "var(--teal)"],
  subscriptions: ["play", "var(--indigo)"], income: ["savings", "var(--green)"], deposit: ["savings", "var(--green)"],
  insurance: ["shield", "var(--blue)"], payments: ["transfer", "var(--gray)"], transfer: ["transfer", "var(--gray)"],
  "personal care": ["star", "var(--mint)"], "spending money": ["cash", "var(--green)"], taxes: ["percent", "var(--gray)"],
};

/// The category group's icon in a small tinted circle; transfers show arrows (RecurringIcon).
export function categoryIcon(group, { isTransfer = false, isIncome = false } = {}) {
  const [name, color] = isTransfer ? ["transfer", "var(--gray)"]
    : categoryStyles[(group ?? (isIncome ? "Income" : "")).toLowerCase()] ?? ["tag", "var(--gray)"];
  return el("span", { className: "category-icon", style: `--icon-color: ${color}` }, icon(name));
}

/// The amount's color when it's a change: red down, green up, gray none.
export function changeText(cents) {
  if (cents === 0) return el("span", { className: "muted" }, money(0));
  return el("span", { className: cents < 0 ? "negative" : "positive" }, `${cents > 0 ? "↗" : "↘"} ${money(Math.abs(cents))}`);
}

/// Status of a forecast entry or register row (ForecastStatusIcon).
export function statusIcon(status) {
  const [name, className, label] = {
    cleared: ["check", "cleared", "Cleared"],
    pending: ["clock", "pending", "Pending"],
    estimated: ["estimated", "estimated", "Estimated from recurring item"],
  }[status];
  return el("span", { className: `status-icon ${className}`, title: label }, icon(name), el("span", { className: "visually-hidden" }, label));
}

// MARK: Filter controls (the app's filter bar chips)

/// A menu of choices, like the app's FilterChip with a picker.
export function selectChip(label, options, value, onChange) {
  return el("label", { className: "select" }, el("span", { className: "visually-hidden" }, label),
    el("select", { onChange: (e) => onChange(e.target.value) },
      options.map((o) => el("option", { value: o.value, selected: String(o.value) === String(value) }, o.title))));
}

/// An on/off chip (ToggleChip).
export function toggleChip(title, isOn, onChange) {
  return el("button", { type: "button", className: `chip-toggle ${isOn ? "on" : ""}`, "aria-pressed": String(isOn), onClick: () => onChange(!isOn) },
    isOn ? icon("check", "icon small") : null, title);
}

let menuCount = 0;

/// Choose any number of options, or all (MultiSelectChip). Changes apply when the menu closes,
/// so several can be checked in one visit.
export function multiSelectChip({ allTitle, noun, options, selected, onChange }) {
  const id = `menu-${++menuCount}`;
  const pending = new Set(selected);
  const title = selected.size === 0 ? allTitle
    : selected.size === 1 ? (options.find((o) => selected.has(o.id))?.name ?? allTitle) : `${selected.size} ${noun}`;
  const boxes = options.map((option) => {
    const box = el("input", { type: "checkbox", checked: pending.has(option.id), onChange: (e) => {
      if (e.target.checked) pending.add(option.id); else pending.delete(option.id);
      all.checked = pending.size === 0;
    } });
    return el("label", { className: "menu-option" }, box, option.dot ? el("i", { className: "legend-dot", style: `background: ${option.dot}` }) : null, option.name);
  });
  const all = el("input", { type: "checkbox", checked: pending.size === 0, onChange: (e) => {
    if (e.target.checked) { pending.clear(); for (const label of boxes) label.querySelector("input").checked = false; }
    else e.target.checked = true;
  } });
  const menu = el("div", { id, className: "menu-popover", popover: "auto" },
    el("label", { className: "menu-option all" }, all, allTitle), boxes);
  menu.addEventListener("toggle", (event) => {
    if (event.newState !== "closed") return;
    const changed = pending.size !== selected.size || [...pending].some((v) => !selected.has(v));
    if (changed) onChange(new Set(pending));
  });
  const button = el("button", { type: "button", className: `chip-toggle ${selected.size ? "on" : ""}`, popovertarget: id }, title, icon("chevron", "icon small"));
  button.addEventListener("click", () => queueMicrotask(() => {
    const rect = button.getBoundingClientRect();
    menu.style.left = `${Math.min(rect.left, window.innerWidth - menu.offsetWidth - 8)}px`;
    menu.style.top = `${rect.bottom + 6}px`;
  }));
  return el("span", {}, button, menu);
}

/// A "•••" button that opens a short list of actions, like the app's swipe actions and menus.
/// `actions` is [{ title, onClick, isDestructive, disabled }], with empty ones left out.
export function actionMenu({ id, label, actions, disabled }) {
  const menu = el("div", { id: `${id}-menu`, className: "menu-popover action-menu", popover: "auto" },
    actions.filter(Boolean).map(({ title, onClick, isDestructive, disabled }) => el("button", {
      type: "button", className: `plain-button menu-option ${isDestructive ? "destructive" : ""}`, disabled,
      onClick: () => { menu.hidePopover(); button.focus({ preventScroll: true }); onClick(); },
    }, title)));
  const button = el("button", { type: "button", id, className: "row-button menu-button-small", popovertarget: menu.id, disabled, "aria-label": label, title: label }, icon("more"));
  menu.addEventListener("toggle", (event) => {
    if (event.newState !== "open") return;
    const rect = button.getBoundingClientRect();
    const isAbove = rect.bottom + 6 + menu.offsetHeight > window.innerHeight;
    menu.style.left = `${Math.max(8, rect.right - menu.offsetWidth)}px`;
    menu.style.top = `${isAbove ? Math.max(8, rect.top - 6 - menu.offsetHeight) : rect.bottom + 6}px`;
  });
  return el("span", { className: "action-menu-holder" }, button, menu);
}

/// Swift's percent style: "12.5%".
export const percent = (value, digits = 1) => `${(value * 100).toFixed(digits)}%`;
