// Upcoming Events, like the app's: birthdays, anniversaries, and special days by how soon they
// come up, with the next one large at the top and a search by name. Clicking one opens its form.

import { el, icon, badge, colors, formatDate } from "./ui.js";
import { eventCountdowns, eventCountdownText } from "./calc.js";
import { eventKinds as kinds } from "./records.js";

export function eventsPage({ model, view, setView, planning }) {
  const newButton = el("button", { type: "button", id: "new-item", className: "small-button", onClick: () => planning.openEvent() }, "New Event");
  const all = eventCountdowns(model);
  const query = (view.search ?? "").trim().toLowerCase();
  const countdowns = all.filter((c) => !query || c.event.name.toLowerCase().includes(query));

  const page = el("div", { className: "recurring" });
  if (all.length === 0) {
    page.append(el("section", { className: "card empty" }, el("h3", {}, "No Events"),
      el("p", {}, "Add birthdays and anniversaries to count down to them."), newButton));
    return page;
  }
  if (!query) page.append(nextEventCard(countdowns[0], countdowns.filter((c) => c.daysUntil <= 30).length));

  const search = el("input", { type: "search", id: "events-search", placeholder: "Name", value: view.search ?? "", "aria-label": "Search events" });
  search.addEventListener("input", () => setView({ search: search.value }, { keepFocus: "events-search" }));
  page.append(el("div", { className: "toolbar" }, el("label", { className: "search" }, icon("search"), search), newButton));

  page.append(countdowns.length
    ? el("div", { className: "list-card" }, countdowns.map((countdown) => eventRow(countdown, planning)))
    : el("section", { className: "card empty" }, "No events match."));
  return page;
}

/// The soonest event, large, with how many more are coming in the next 30 days.
function nextEventCard(countdown, soonCount) {
  return el("section", { className: "card next-event", style: `--tint: ${colors.events}` },
    el("div", { className: "next-event-text" },
      el("div", { className: "tile-title muted" }, badge("gift", colors.events), el("strong", {}, "Next Up")),
      el("h3", { className: "headline" }, countdown.event.name),
      el("span", { className: "muted" }, formatDate(countdown.nextDate, { weekday: "long", month: "long", day: "numeric" })),
      soonCount > 1 ? el("span", { className: "caption" }, `${soonCount} events in the next 30 days`) : null),
    el("div", { className: "next-event-count" },
      countdown.daysUntil === 0
        ? el("span", { className: "count-today" }, "Today")
        : [el("span", { className: "count-number" }, countdown.daysUntil.toLocaleString()),
          el("span", { className: "count-unit" }, countdown.daysUntil === 1 ? "day" : "days")]));
}

function eventRow(countdown, planning) {
  const event = countdown.event;
  const kind = kinds[event.kind] ?? kinds.specialDay;
  let subtitle = `${kind.title} · ${formatDate(countdown.nextDate, { weekday: "short", month: "short", day: "numeric" })}`;
  if (countdown.years) subtitle += event.kind === "birthday" ? ` · Turns ${countdown.years}` : ` · ${countdown.years} years`;
  return el("div", { className: "list-row manage-row" }, el("button", { type: "button", id: `item-open-${event.id}`, className: "plain-button manage-open", "aria-haspopup": "dialog", onClick: () => planning.openEvent(event) },
    el("span", { className: "event-icon" }, icon(kind.icon)),
    el("div", { className: "item-text" }, el("span", {}, event.name), el("span", { className: "caption" }, subtitle)),
    el("span", { className: `countdown ${countdown.daysUntil <= 7 ? "soon" : ""}` }, eventCountdownText(countdown.daysUntil)),
    event.remind ? null : el("span", { className: "bell", title: "No reminder" }, icon("bellSlash"), el("span", { className: "visually-hidden" }, "No reminder"))));
}
