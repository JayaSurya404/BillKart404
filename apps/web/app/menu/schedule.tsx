export type WindowSlot = { days: number[]; opens: string; closes: string };
const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export function describe(slot: WindowSlot) {
  const when =
    slot.days.length === 7
      ? "Daily"
      : days.filter((_, i) => slot.days.includes(i)).join(", ");
  return (
    when +
    " · " +
    slot.opens +
    "–" +
    slot.closes +
    (slot.closes < slot.opens ? " next day" : "") +
    " IST"
  );
}
export function Schedule({
  slots,
  change,
}: {
  slots: WindowSlot[];
  change: (rows: WindowSlot[]) => void;
}) {
  function update(index: number, slot: WindowSlot) {
    change(slots.map((row, i) => (i === index ? slot : row)));
  }
  return (
    <div className="service">
      <h3>Weekly menu schedule</h3>
      <p>
        {slots.length
          ? "Show this category during any of these times. Choose the days each period starts."
          : "No time restrictions. Add a time to limit when this category appears."}{" "}
        All times are in India (IST). Shop hours and pauses still apply to
        orders.
      </p>
      {slots.map((slot, index) => (
        <fieldset key={index} className="period">
          <legend>Period {index + 1}</legend>
          <div className="days">
            {days.map((day, i) => {
              const on = slot.days.includes(i);
              return (
                <button
                  type="button"
                  key={day}
                  aria-pressed={on}
                  onClick={() =>
                    update(index, {
                      ...slot,
                      days: on
                        ? slot.days.filter((d) => d !== i)
                        : [...slot.days, i].sort(),
                    })
                  }
                >
                  {day}
                </button>
              );
            })}
          </div>
          <div className="times">
            {(["opens", "closes"] as const).map((field) => (
              <label key={field}>
                {field === "opens" ? "From" : "Until"}
                <input
                  type="time"
                  required
                  value={slot[field]}
                  onChange={(e) =>
                    update(index, { ...slot, [field]: e.target.value })
                  }
                />
              </label>
            ))}
          </div>
          <div className="actions">
            <small>
              {!slot.days.length
                ? "Select at least one day"
                : slot.opens === slot.closes
                  ? "Choose different times"
                  : slot.closes < slot.opens
                    ? "Ends the next day"
                    : "Ends the same day"}
            </small>
            <button
              type="button"
              aria-label={"Remove period " + (index + 1)}
              onClick={() => change(slots.filter((_, i) => i !== index))}
            >
              Remove
            </button>
          </div>
        </fieldset>
      ))}
      <button
        type="button"
        disabled={slots.length >= 14}
        onClick={() =>
          change([
            ...slots,
            { days: [0, 1, 2, 3, 4, 5, 6], opens: "07:00", closes: "11:00" },
          ])
        }
      >
        + Add time
      </button>
    </div>
  );
}
