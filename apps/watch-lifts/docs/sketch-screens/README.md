# Session sketch screens (throwaway)

Emery emulator (200 × 228) screenshots of the screens in
[Watch Session Explanation](../Watch%20Session%20Explanation.md) "On the wrist",
drawn by the prototype in `watch-lifts-watchapp/src/c/prototype/` with fixed
sample data. This branch is for viewing only and is never merged.

The title bar and the heart-rate and clock bar are the app's own (40 px each,
Gothic 28 bold), which leaves 148 px between them. The emulator shows its
own clock (not 17:20) and no heart rate ("..."). Colours are as the SDK's
screenshot corrects them for the display, so the title's chrome yellow reads
as peach.

- `01-no-session.png`: as drawn.
- `02-session-received.png`: the lifters head two columns once, and each
  exercise's loads sit under them, so the names are not repeated per row; the
  unit and bar share the bottom line with "Select: start".
- `03-exercise-two-lifters.png`: as drawn. Turn half blue with white type; its
  load line in Bitham 30 black; the name is not set in capitals.
- `04-short-set.png`: as drawn; "of 5" small, after the reps.
- `05-resting.png`: as drawn, Chloe's half filled, "rest 2:10".
- `06-rested.png`: "rested 3:00" knocked out in a white box, so the change
  shows from across the rack.
- `07-menu-take-back.png`: the sit-out rows drop the exercise name, which is
  in the title ("Ruth sits out").
- `08-one-sitting-out.png`: as drawn.
- `09-lifter-alone.png`: the load on its own line in Bitham 42 bold, the reps
  under it in Bitham 30 black.
- `10-finish.png`: fits only without the heart-rate and clock bar, as the
  document's frame draws it (188 px); with the bar there are 148 px for about
  180 px of lines, so it would scroll (not shot).
- `11-waiting-for-phone.png`: as drawn, with the bar kept and the blank lines
  dropped.
- `12-sent-to-phone.png`: as drawn, likewise.
- `13-new-session-question.png`: the question has no frame in the document;
  title "New session", the question, then what Select and Select held do.
- `14-worst-two-lifters.png`: 19-byte exercise title (drops to Gothic 24
  bold), 11-byte names, set 8/8, "102.5 lb x 5" still fits Bitham 30 black,
  "28.75/side", "rested 10:42".
- `15-worst-two-lifters-short.png`: "102.5 lb x 4 of 5" does not fit
  Bitham 30 black and drops to Gothic 28 bold, the same size as the title.
- `16-worst-lifter-alone.png`: "999.5 lb", "x 12 of 15", "477.25/side".
- `17-worst-session-received.png`: two 11-byte names end the title in an
  ellipsis; the column heads hold them whole.
- `18-worst-menu.png`: 11-byte names in the menu, "set 8, 12 reps".
- `19-worst-finish.png`: eight sets of two-digit reps fit; the names end in
  an ellipsis ("Christo…").
