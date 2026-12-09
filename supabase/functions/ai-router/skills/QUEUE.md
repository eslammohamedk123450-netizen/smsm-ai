# Skill queue

The loop: a skill is registered only when its test passes, and the next unregistered skill is
the next thing to write a test for.

```
write the test  ->  run skills/verify/run.ts  ->  passing: registered, the planner gets it
                                              ->  failing or missing: refused, with the reason
```

Registered today: **105** of 107.

1. `site.build_page` - site (refused: no_test)
2. `site.build_site` - site (refused: no_test)
