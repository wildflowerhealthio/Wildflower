# Rep trial

A small watchapp of its own, beside WatchLifts and not part of it, to find out
what the accelerometer can say about a set
([#2124](https://github.com/wildflowerhealthio/Wildflower/issues/2124)). It
records a set at 50 samples a second, shows the reps it finds, asks how many
there were and keeps the recording on the phone. It touches no workout and no
one's record.

## Recording a set

1. Up and Down choose the lift.
2. Select once set up, before the first rep; Select again after the last.
3. Up and Down set how many reps were done, from 5. Select sends the set.

The bars are the reps found, each as tall as its way up was long. Back while
recording ends the set and loses nothing; Back after that throws it away. A
set is recorded for at most 150 seconds. The app has to be the one open, so it
can't run during a WatchLifts workout.

## Building and collecting

```sh
pebble build
pebble install --cloudpebble build/rep-trial.pbw
PYTHONUNBUFFERED=1 pebble logs --cloudpebble | tee trial.log
node tools/read-log.ts trial.log sets
```

The phone prints every set it keeps each time the app starts, so sets recorded
at the gym can be collected later: start the log, then open the app. Each set
becomes a CSV of x, y and z in thousandths of g, named with its lift and the
reps done.

`tools/count-reps.c` runs the watch's own counter over those files, to try a
change to it on every set recorded so far. How to build it is in the file.

## How reps are found

`src/c/rep-count.c`: the strength of the acceleration, less gravity, is summed
into a speed, up or down. A rep is one stretch up, told from the next by a
stretch down. One set of constants serves all five lifts and any way of
wearing the watch.

Tried on a public set of wristband recordings of the same five lifts
([tracking-barbell-exercises](https://github.com/daveebbelaar/tracking-barbell-exercises);
not copied here, as it has no licence), four people, 12.5 samples a second
stretched to 50, repeated recordings and those with lost samples left out:

|                                           | Count equals the planned reps |
| ----------------------------------------- | ----------------------------- |
| As recorded, cut close to the reps        | 42 of 53                      |
| With 5 still seconds put before and after | 37 of 53                      |
| The same, gravity read 2% high or low     | 35 and 36 of 53               |

The planned reps are not always the reps done: an earlier version disagreed
with the plan on 10 sets, and in 8 of those the plot shows another number of
reps than planned. So the counter is somewhat better than the table, by an
amount only sets with a true count can tell.

## Not known yet

- Anything about a real watch: this has run on the emulator only, with
  recordings played into it.
- Whether the phone's log reaches `pebble logs --cloudpebble`, which
  collecting the sets depends on.
- What taking the bar off the rack and putting it back look like. The public
  recordings leave them out, and each could count as a rep.
- How well the time a rep takes can be read. The first rep's is the least
  sure: drift before it can lengthen it.
- Losses are told from the watch's timestamps. A clock that jumps and a sensor
  off its rate, both at once, can hide a short one.
