UPDATE public.sources
SET enabled = true, last_error = NULL
WHERE id = 'tsfjazz'
  AND enabled = false
  AND last_error = 'The album souvenir programme archive could not be verified';
