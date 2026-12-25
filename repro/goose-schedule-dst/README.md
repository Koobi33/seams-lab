# goose schedules run an hour off after a DST change

`src/main.rs` makes the same `Job::new_async_tz` call as goose's `scheduler/full.rs`. `run.sh` starts it in a synthetic POSIX time zone whose DST begins 7 seconds later, with a cron that is only valid in the current hour, then starts it again after the switch.

```
bash run.sh
```

After the switch the first process keeps firing although the local hour no longer matches the cron. The restarted process does not fire.
