const _MONTHS_SHORT = [ "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec" ];

const _MONTHS_LONG = [ "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December" ];

function isoToAmPm(isoStr) {
  const d = new Date(isoStr);
  const h = d.getHours(), m = d.getMinutes();
  const period = h < 12 ? "am" : "pm";
  const hour = h % 12 || 12;
  return `${hour}:${String(m).padStart(2, "0")}${period}`;
}

function hhmmToAmPm(hhmmStr) {
  const [h, m] = hhmmStr.split(":").map(Number);
  const period = h < 12 ? "am" : "pm";
  const hour = h % 12 || 12;
  return `${hour}:${String(m).padStart(2, "0")}${period}`;
}

function isoMin(iso) {
  const d = new Date(iso);
  return d.getHours() * 60 + d.getMinutes();
}

function dayTimedEvents(date) {
  return state.gcalEvents.filter(e => !e.allday && sameDay(date, e.start) && !state.tlHidden.event[eventKey(e)] && !e.plan_covered);
}

function sameDay(date, isoStr) {
  const d = new Date(isoStr);
  return d.getFullYear() === date.getFullYear() && d.getMonth() === date.getMonth() && d.getDate() === date.getDate();
}

function isToday(date) {
  return sameDay(date, (new Date).toISOString());
}

function viewDay() {
  return formatDateYMD(state.currentDate);
}

function formatTodoDate(date) {
  return `${weekdayOf(date).long}, ${_MONTHS_LONG[date.getMonth()]} ${date.getDate()}`;
}
