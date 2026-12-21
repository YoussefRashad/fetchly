# Amendment 6 to 2026-12-05-ytdlp-literal-names: two corrections to amendment 5

The tests lane stopped before writing specs for amendment 5 on two contradictions in its text
(`.superpowers/ytdlp-literal/run-tests5/final.txt`). The owner chose (2026-12-07) to correct both here, without a
plan-critique round: they restore amendment 5's stated intent and add no design. Amendment 5 is otherwise unchanged.

1. Add's work-folder name walk (amendment 5 item 5, second bullet, "Add also refuses a folder whose path has a part
   named like a work folder ..."). It applies only to parts Add would make: Add refuses a folder when a part it would
   create (missing at Add) is named like a work folder and that part's parent has the data folder's `folderIdentity`
   or a `null` one. A part that already exists is not refused by this walk; whether the folder itself is a work folder
   is `isWorkFolder`'s question (first bullet). So Add refuses a work folder itself and a missing
   `ytdlp-work-abc123` directly in the data folder (also with the data folder reached through an alias), and accepts a
   folder inside an existing work folder (existing or missing below it), a sibling of a work folder, and the same
   name under an unrelated parent, as amendment 5's tests require.
2. The restored-folder examples in amendment 5's tests ("B1, Add and start") are fully qualified: a job in a verified
   distinct folder starts as today, including restored folders `D:\100% Media` and `D:\$Media`. The drive-relative
   spellings `D:100% Media` and `D:$Media` stay refused at start by amendment 4's fixed-folder rule
   (`FOLDER_NOT_FIXED`), and the tests include them as refusal cases.

Acceptance: as amendment 5.
