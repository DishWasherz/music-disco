-- Section 12: extend entries.status with 'kept' and 'let_go'
ALTER TABLE entries DROP CONSTRAINT entries_status_check;
ALTER TABLE entries ADD CONSTRAINT entries_status_check
  CHECK (status IN ('new', 'later', 'on_deck', 'not_for_me', 'kept', 'let_go'));
