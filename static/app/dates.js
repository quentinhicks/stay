const _MONTHS_SHORT = [ "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec" ];

const _MONTHS_LONG = [ "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December" ];

function hhmmToAmPm(hhmm) {
  const [h, m] = hhmm.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")}${h < 12 ? "am" : "pm"}`;
}

const isoToAmPm = iso => hhmmToAmPm(clockHHMM(isoMin(iso)));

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

function humanMinutes(m) {
  if (!m) return "";
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h} hr ${r}` : `${h} hr`;
}
