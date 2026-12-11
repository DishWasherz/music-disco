-- Apply after the duplicate review report has been reviewed and the approved
-- duplicate rows have been consolidated. This statement does not delete data.
CREATE UNIQUE INDEX mentions_release_source_url_key
  ON public.mentions (release_id, source, url);
