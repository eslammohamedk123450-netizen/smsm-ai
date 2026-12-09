# Skill queue

The loop: a skill is registered only when its test passes, and the next unregistered skill is
the next thing to write a test for.

```
write the test  ->  run skills/verify/run.ts  ->  passing: registered, the planner gets it
                                              ->  failing or missing: refused, with the reason
```

Registered today: **114** of 114.

Nothing is waiting: every skill that claims to run here is tested and registered.
