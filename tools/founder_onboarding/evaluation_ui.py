"""Small preview-only adapter of the existing native conversation controls."""


def native_evaluation_script(body):
    replacements={
        'async function submitMessage(retry=false) {': '''async function submitMessage(retry=false) {
      if(["research_api_evaluation","founder_daily_marketing"].includes(ai?.billing) && !ai.available){
        throw new Error((ai.last_attempt?.message || "This evaluation is unavailable.") + " Your draft is kept. Local-only saving is a separate explicit action.");
      }''',
        '      let review = "";': '''      const attempt = ["research_api_evaluation","founder_daily_marketing"].includes(ai.billing) ? ai.last_attempt : null;
      const sessionTerms = ai.billing === "founder_daily_marketing" ? '<p>Daily marketing session: up to '+escape(ai.terms.max_attempts)+' explicit sends; estimated budget $'+escape(ai.terms.max_total_estimate_usd)+'. Expires '+escape(ai.terms.expires_at)+'. Estimates are not a billing cap. No automatic renewal or retries. Each question requires its own exact-request consent.</p>'+(ai.intelligence ? '<p role="status">'+escape(ai.intelligence.notice)+'</p>' : '') : '';
      const evaluationReceipt = attempt ? '<details><summary>Last AI attempt</summary><p role="status">'+escape(attempt.message)+'</p>'+
        '<p>Provider HTTP status: '+escape(attempt.http_status ?? 'not recorded')+'. Provider request ID: '+escape(attempt.provider_request_id || 'not recorded')+'.</p>'+
        '<p>Client request ID: '+escape(attempt.client_request_id || 'not recorded')+'.</p>'+
        (attempt.usage ? '<p>Reported tokens: '+escape(attempt.usage.input_tokens ?? 'unknown')+' input; '+escape(attempt.usage.output_tokens ?? 'unknown')+' output. These are usage metadata, not a billing receipt.</p>' : '<p>No provider token usage recorded. A spent attempt alone does not establish a charge.</p>')+'</details>' : '';
      let review = "";''',
        'appendTools(status + (!aiPreview': 'appendTools(status + sessionTerms + evaluationReceipt + (!aiPreview',
    }
    for anchor,replacement in replacements.items():
        if body.count(anchor)!=1:
            raise RuntimeError('Reviewed native evaluation UI seam changed; no unreviewed fallback served.')
        body=body.replace(anchor,replacement,1)
    return body
