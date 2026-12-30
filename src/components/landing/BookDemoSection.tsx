import {Calendar, CheckCircle2, ChevronLeft, ChevronRight, Clock, Mail, User} from 'lucide-react';
import {useMemo, useState, type FormEvent} from 'react';

const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const TIME_SLOTS = [
  '9:00 AM',
  '9:30 AM',
  '10:00 AM',
  '10:30 AM',
  '11:00 AM',
  '11:30 AM',
  '1:00 PM',
  '1:30 PM',
  '2:00 PM',
  '2:30 PM',
  '3:00 PM',
  '3:30 PM',
  '4:00 PM',
  '4:30 PM',
];

const DEMO_SLOT_BUFFER_MINUTES = 60;

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function parseSlotMinutes(slot: string): number {
  const match = slot.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!match) return 0;
  let hours = Number(match[1]);
  const minutes = Number(match[2]);
  const period = match[3].toUpperCase();
  if (period === 'PM' && hours !== 12) hours += 12;
  if (period === 'AM' && hours === 12) hours = 0;
  return hours * 60 + minutes;
}

export interface DemoTimeSlotState {
  slot: string;
  disabled: boolean;
}

export function getDemoTimeSlotStates(
  selectedDate: Date,
  now: Date = new Date(),
): DemoTimeSlotState[] {
  const isToday = isSameDay(selectedDate, now);
  const cutoffMs = now.getTime() + DEMO_SLOT_BUFFER_MINUTES * 60_000;

  return TIME_SLOTS.map((slot) => {
    if (!isToday) {
      return {slot, disabled: false};
    }
    const mins = parseSlotMinutes(slot);
    const slotDate = new Date(
      selectedDate.getFullYear(),
      selectedDate.getMonth(),
      selectedDate.getDate(),
      Math.floor(mins / 60),
      mins % 60,
      0,
      0,
    );
    return {
      slot,
      disabled: slotDate.getTime() <= cutoffMs,
    };
  });
}

function isSelectableDemoDate(date: Date, today: Date): boolean {
  const day = startOfDay(date);
  if (day < today) return false;
  const dow = day.getDay();
  return dow !== 0 && dow !== 6;
}

function getNextSelectableDate(from: Date): Date {
  const cursor = startOfDay(from);
  for (let i = 0; i < 14; i += 1) {
    if (isSelectableDemoDate(cursor, startOfDay(from))) {
      return cursor;
    }
    cursor.setDate(cursor.getDate() + 1);
  }
  return startOfDay(from);
}

export function getInitialDemoDateAndTime(now: Date = new Date()): {
  date: Date;
  time: string;
} {
  const today = startOfDay(now);
  const firstCandidate = getNextSelectableDate(today);
  const slots = getDemoTimeSlotStates(firstCandidate, now);
  const firstOpen = slots.find((s) => !s.disabled);
  if (firstOpen) {
    return {date: firstCandidate, time: firstOpen.slot};
  }
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const nextWeekday = getNextSelectableDate(tomorrow);
  const nextSlots = getDemoTimeSlotStates(nextWeekday, now);
  return {
    date: nextWeekday,
    time: nextSlots.find((s) => !s.disabled)?.slot ?? TIME_SLOTS[0],
  };
}

export function BookDemoSection() {
  const now = useMemo(() => new Date(), []);
  const today = useMemo(() => startOfDay(now), [now]);
  const initialSelection = useMemo(() => getInitialDemoDateAndTime(now), [now]);

  const [viewMonth, setViewMonth] = useState<Date>(
    () => new Date(initialSelection.date.getFullYear(), initialSelection.date.getMonth(), 1),
  );
  const [selectedDate, setSelectedDate] = useState<Date>(initialSelection.date);
  const [selectedTime, setSelectedTime] = useState<string>(initialSelection.time);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<{
    name: string;
    email: string;
    dateLabel: string;
    time: string;
  } | null>(null);

  const timeZone = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local Time';
    } catch {
      return 'Local Time';
    }
  }, []);

  const monthLabel = useMemo(
    () =>
      viewMonth.toLocaleDateString('en-US', {
        month: 'long',
        year: 'numeric',
      }),
    [viewMonth],
  );

  const calendarDays = useMemo(() => {
    const year = viewMonth.getFullYear();
    const month = viewMonth.getMonth();
    const firstWeekday = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();

    const cells: Array<Date | null> = [];
    for (let i = 0; i < firstWeekday; i += 1) {
      cells.push(null);
    }
    for (let d = 1; d <= daysInMonth; d += 1) {
      cells.push(new Date(year, month, d));
    }
    return cells;
  }, [viewMonth]);

  const slotStates = useMemo(
    () => getDemoTimeSlotStates(selectedDate, new Date()),
    [selectedDate],
  );

  const handleSelectDate = (date: Date) => {
    const normalized = startOfDay(date);
    setSelectedDate(normalized);
    const nextStates = getDemoTimeSlotStates(normalized, new Date());
    const currentStillOpen = nextStates.some((s) => s.slot === selectedTime && !s.disabled);
    if (!currentStillOpen) {
      const firstOpen = nextStates.find((s) => !s.disabled);
      setSelectedTime(firstOpen?.slot ?? '');
    }
  };

  const canGoPrevMonth =
    viewMonth.getFullYear() > today.getFullYear() ||
    (viewMonth.getFullYear() === today.getFullYear() &&
      viewMonth.getMonth() > today.getMonth());

  const selectedDateLabel = selectedDate.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

  const handlePrevMonth = () => {
    if (!canGoPrevMonth) return;
    setViewMonth(new Date(viewMonth.getFullYear(), viewMonth.getMonth() - 1, 1));
  };

  const handleNextMonth = () => {
    setViewMonth(new Date(viewMonth.getFullYear(), viewMonth.getMonth() + 1, 1));
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    const trimmedEmail = email.trim();

    if (!trimmedName) {
      setError('Please enter your name.');
      return;
    }
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError('Please enter a valid email address.');
      return;
    }
    if (!selectedTime) {
      setError('Please select a time slot.');
      return;
    }

    setError(null);
    setSubmitted({
      name: trimmedName,
      email: trimmedEmail,
      dateLabel: selectedDateLabel,
      time: selectedTime,
    });
  };

  return (
    <div className="mx-auto max-w-6xl">
      <div className="mx-auto max-w-2xl text-center">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
          <Calendar className="h-3.5 w-3.5" />
          <span>Live 1-on-1 Walkthrough</span>
        </span>
        <h2 className="mt-3 font-['Plus_Jakarta_Sans','Inter',system-ui,sans-serif] text-2xl sm:text-4xl font-bold tracking-tight text-slate-900 leading-[1.15]">
          Book a Demo
        </h2>
        <p className="mx-auto mt-3 max-w-[60ch] text-sm sm:text-base text-slate-600 leading-[1.6]">
          Choose a date and time for a personalized 20-minute walkthrough of DeckLedger tailored to your store’s inventory and sales channels.
        </p>
      </div>

      <div className="mt-10 rounded-3xl border border-slate-200 bg-white p-5 sm:p-8 shadow-xs">
        {submitted ? (
          <div className="mx-auto max-w-lg py-8 text-center space-y-4">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-700">
              <CheckCircle2 className="h-6 w-6" />
            </div>
            <h3 className="font-['Plus_Jakarta_Sans','Inter',system-ui,sans-serif] text-xl font-bold text-slate-900">
              Demo Request Confirmed
            </h3>
            <p className="text-sm text-slate-600 leading-[1.6]">
              Thanks, <span className="font-semibold text-slate-900">{submitted.name}</span>. We’ve reserved{' '}
              <span className="font-semibold text-slate-900">
                {submitted.dateLabel} at {submitted.time}
              </span>{' '}
              ({timeZone}) and sent a calendar invite to{' '}
              <span className="font-semibold text-slate-900">{submitted.email}</span>.
            </p>
            <div className="pt-2">
              <button
                type="button"
                onClick={() => {
                  setSubmitted(null);
                  setName('');
                  setEmail('');
                }}
                className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 motion-safe:transition-colors"
              >
                Book another time
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} noValidate className="grid grid-cols-1 lg:grid-cols-12 gap-8">
            {/* Calendar */}
            <div className="lg:col-span-5 space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-slate-900">{monthLabel}</span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={handlePrevMonth}
                    disabled={!canGoPrevMonth}
                    aria-label="Previous month"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={handleNextMonth}
                    aria-label="Next month"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                {WEEKDAY_LABELS.map((day) => (
                  <div key={day} className="py-1">
                    {day}
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-7 gap-1.5" role="grid" aria-label="Demo date calendar">
                {calendarDays.map((date, idx) => {
                  if (!date) {
                    return <div key={`empty-${idx}`} className="h-10" />;
                  }
                  const selectable = isSelectableDemoDate(date, today);
                  const isSelected = isSameDay(date, selectedDate);
                  const label = date.toLocaleDateString('en-US', {
                    weekday: 'long',
                    month: 'long',
                    day: 'numeric',
                    year: 'numeric',
                  });

                  return (
                    <button
                      key={date.toISOString()}
                      type="button"
                      disabled={!selectable}
                      aria-label={label}
                      aria-pressed={isSelected}
                      onClick={() => handleSelectDate(date)}
                      className={`h-10 rounded-xl text-xs font-semibold tabular-nums motion-safe:transition-colors ${
                        isSelected
                          ? 'bg-emerald-600 text-white shadow-xs'
                          : selectable
                            ? 'bg-slate-50 text-slate-800 hover:bg-emerald-50 hover:text-emerald-800 border border-slate-200/70'
                            : 'text-slate-300 cursor-not-allowed'
                      }`}
                    >
                      {date.getDate()}
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] text-slate-500">
                Weekdays available · Times shown in <span className="font-medium text-slate-700">{timeZone}</span>
              </p>
            </div>

            {/* Time Selection */}
            <div className="lg:col-span-3 space-y-3 border-t lg:border-t-0 lg:border-l border-slate-200 pt-6 lg:pt-0 lg:pl-6">
              <div className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                <Clock className="h-4 w-4 text-emerald-600" />
                <span>Select a Time</span>
              </div>
              <p className="text-xs font-medium text-slate-500">{selectedDateLabel}</p>

              <div className="grid grid-cols-2 gap-2 max-h-[296px] overflow-y-auto pr-1">
                {slotStates.map(({slot, disabled}) => {
                  const active = selectedTime === slot && !disabled;
                  return (
                    <button
                      key={slot}
                      type="button"
                      disabled={disabled}
                      aria-pressed={active}
                      onClick={() => setSelectedTime(slot)}
                      className={`rounded-xl border px-2.5 py-2 text-xs font-semibold tabular-nums motion-safe:transition-colors ${
                        disabled
                          ? 'border-slate-100 bg-slate-50 text-slate-300 line-through cursor-not-allowed'
                          : active
                            ? 'border-emerald-600 bg-emerald-50 text-emerald-800 ring-1 ring-emerald-600'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-emerald-300 hover:bg-emerald-50/40'
                      }`}
                    >
                      {slot}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Name & Email Form */}
            <div className="lg:col-span-4 space-y-4 border-t lg:border-t-0 lg:border-l border-slate-200 pt-6 lg:pt-0 lg:pl-6 flex flex-col justify-between">
              <div className="space-y-4">
                <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/60 px-3.5 py-2.5 text-xs">
                  <div className="font-semibold text-emerald-900">Selected Slot</div>
                  <div className="mt-0.5 text-emerald-800 tabular-nums">
                    {selectedDateLabel} · {selectedTime}
                  </div>
                </div>

                <div>
                  <label htmlFor="demo-name" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Your Name
                  </label>
                  <div className="relative">
                    <User className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                    <input
                      id="demo-name"
                      type="text"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Alex Rivera"
                      className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="demo-email" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Email Address
                  </label>
                  <div className="relative">
                    <Mail className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                    <input
                      id="demo-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="alex@cardshop.com"
                      className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                    />
                  </div>
                </div>

                {error && (
                  <p role="alert" className="text-xs font-medium text-rose-600">
                    {error}
                  </p>
                )}
              </div>

              <button
                type="submit"
                className="mt-2 inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-emerald-700 motion-safe:transition-colors"
              >
                <Calendar className="h-4 w-4" />
                <span>Confirm Demo Booking</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
