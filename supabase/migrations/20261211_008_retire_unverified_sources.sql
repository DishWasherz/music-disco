DELETE FROM public.sources WHERE id = 'hearing_things';

UPDATE public.sources
SET enabled = false,
    last_error = 'The album souvenir programme archive could not be verified'
WHERE id = 'tsfjazz';
