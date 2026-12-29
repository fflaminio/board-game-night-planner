-- One note per day, shown on the calendar.
CREATE TABLE IF NOT EXISTS notes (
  date TEXT PRIMARY KEY,
  text TEXT NOT NULL
);
