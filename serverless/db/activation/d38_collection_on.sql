-- D38 activation: let signed-in students submit the optional About-you answers, course reviews and feedback.
-- Apply ONLY after the client-approved privacy wording is live (DECISIONS.md D38-3, D38-13). Idempotent.
GRANT EXECUTE ON FUNCTION
    public.set_my_demographics(text, text, text), public.submit_review(uuid, integer, text),
    public.submit_feedback(text, text),
    app_private.set_my_demographics(text, text, text), app_private.submit_review(uuid, integer, text),
    app_private.submit_feedback(text, text)
TO authenticated;
