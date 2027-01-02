# GitHub-first workflow

Code changes are made in GitHub, not by prompting Lovable, so they do not
consume Lovable build credits.

## How a change ships

1. Branch from the branch Lovable currently tracks.
2. Make and test the change on the feature branch.
3. Open a pull request into the tracked branch and merge it.
4. Lovable syncs the merged commit into the project preview automatically.
5. Publishing stays a deliberate, manual step in Lovable. A merge never
   publishes by itself.

## Database schema changes

Schema changes ship as three parts together, so code and database never drift:

1. A migration file committed in the same pull request.
2. That exact SQL applied manually in Lovable under More -> Database ->
   SQL editor, in a low-traffic window. Database edits apply directly to
   the live database; there is no staging copy.
3. Generated types updated in the same pull request.

## Guardrails

- Do not prompt Lovable and push to the tracked branch at the same time;
  parallel edits diverge.
- Prompts, templates, workflows and other database or configuration state
  live outside GitHub and need their own deliberate production step.
- Secrets never go in chat, commits, or client-side code.

This file was added as the first GitHub-first test change on 2027-01-02.
