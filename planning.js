// What the Recurring, Savings Goals, Upcoming Events, and Business Expense pages can change.
// planitems.js has the rules and planforms.js the forms; `tools` are app.js's ways of saving.

import { businessSetting, recurringName } from "./calc.js";
import { openRecurringForm, openGoalForm, openAdjustForm, openEventForm, openBusinessForm, goalQuestion } from "./planforms.js";
import { RecurringSession, GoalSession, EventSession, BusinessSession, recurringDraft, nextSkip, skipQuestion, businessDraft } from "./planitems.js";

export function planningWith({ saver, whenReady, quickly, focusBack, isSaving }) {
  const recurring = (item) => new RecurringSession({ item, was: recurringDraft(saver.getModel(), item), isForm: false, ...saver });
  const goalSession = (goal) => new GoalSession({ goal, isForm: false, ...saver });
  return {
    isSaving,

    /// `opener` is the button to put the keyboard back on.
    openRecurring(item = null, opener = `item-open-${item?.id}`) {
      const was = recurringDraft(saver.getModel(), item);
      const session = new RecurringSession({ item, was, ...saver });
      openRecurringForm({
        model: saver.getModel(), item, was,
        onSave: (draft) => whenReady(item ? "Edit Recurring Item" : "Add Recurring Item", draft.isTransfer ? item && recurringName(item) || "Transfer" : draft.payee.trim(), () => session.save(draft)),
        onDelete: () => whenReady("Delete Recurring Item", recurringName(item), () => session.remove()),
        onClose: focusBack(opener),
      });
    },
    addNow: (item) => quickly(item.id, "Add Next Occurrence", recurringName(item), () => recurring(item).addNow()),
    skip(item) {
      const next = nextSkip(saver.getModel(), item);
      if (next.transaction && !confirm(skipQuestion(item, next))) return;
      quickly(item.id, "Skip Next Occurrence", recurringName(item), () => recurring(item).skip(next));
    },
    setActive: (item, isActive) => quickly(item.id, isActive ? "Resume" : "Pause", recurringName(item), () => {
      const session = recurring(item);
      return session.save({ ...session.was, isActive });
    }),

    openGoal(goal = null) {
      const session = new GoalSession({ goal, ...saver });
      openGoalForm({
        model: saver.getModel(), goal,
        onSave: (draft) => whenReady(goal ? "Edit Goal" : "Add Goal", draft.name.trim(), () => session.save(draft)),
        onDelete: () => whenReady("Delete Goal", goal.name, () => session.remove()),
        onClose: focusBack(`item-open-${goal?.id}`),
      });
    },
    adjustGoal(goal, isTakingOut) {
      const session = new GoalSession({ goal, ...saver });
      openAdjustForm({
        goal, isTakingOut,
        onSave: (cents) => whenReady(cents >= 0 ? "Add to Goal" : "Take from Goal", goal.name, () => session.adjust(cents)),
        onClose: focusBack(`item-menu-${goal.id}`),
      });
    },
    markPaid: (goal) => quickly(goal.id, "Mark Goal Paid", goal.name, () => goalSession(goal).markPaid()),
    setArchived: (goal, isArchived) => quickly(goal.id, isArchived ? "Archive Goal" : "Restore Goal", goal.name, () => goalSession(goal).setArchived(isArchived)),
    deleteGoal(goal) {
      if (confirm(goalQuestion(goal))) quickly(goal.id, "Delete Goal", goal.name, () => goalSession(goal).remove());
    },

    openEvent(event = null) {
      const session = new EventSession({ event, ...saver });
      openEventForm({
        event,
        onSave: (draft) => whenReady(event ? "Edit Event" : "Add Event", draft.name.trim(), () => session.save(draft)),
        onDelete: () => whenReady("Delete Event", event.name, () => session.remove()),
        onClose: focusBack(`item-open-${event?.id}`),
      });
    },

    openBusiness(year) {
      const model = saver.getModel();
      const start = businessSetting(model, year);
      const was = { ...businessDraft(start), share: start?.homeOfficePercent };
      const session = new BusinessSession({ year, setting: start?.year === year ? start : null, was, ...saver });
      openBusinessForm({
        model, year, was,
        onSave: (draft) => whenReady("Edit Business Settings", `${year} settings`, () => session.save(draft)),
        onClose: focusBack("business-settings"),
      });
    },
  };
}
