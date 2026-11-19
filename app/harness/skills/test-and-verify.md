---
id: test-and-verify
title: Test and verify
use: Check a result against what was promised, with evidence from real runs
sources: obra/superpowers verification-before-completion (MIT); anthropics/skills webapp-testing (Apache-2.0)
---
1. Turn the request, blueprint and done-when items into a yes/no checklist; claim only from your own fresh run.
2. Launch as the user will (`page_check` from disk or start command). Fix rank-1 console errors, failed loads and blank views first.
3. Drive every promise via the real UI (`page_check` clicks, keys, navigation, start) and read state and counts back.
4. Test edges: first/last item, back past start, second run after restart, 1280×720 and 1920×1080, empty input, double press.
5. Run one `page_audit` across views, then measure specifics (`visual-qa`); batch independent `page_check` calls.
6. Log action, expected, finding at once; mark skipped as not run. After fixes, rerun failed and nearby checks. Stop when every promise and rank 1–2 recheck passes; no unrequested tests.
