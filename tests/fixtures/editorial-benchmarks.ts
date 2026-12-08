// Fictional editorial comparisons. These are examples for human review.
export const editorialBenchmarks = [
  { id:"slogan-close", weak:"Grow through what you grow through.", preferred:"Seedlings in the shady tray took longer to dry. Watering both trays on the same day hid that difference." },
  { id:"restated-belief", weak:"I believe slow chess is good practice. Play slow chess.", preferred:"In a slow game, spend part of the extra time writing down the move you almost made. Later you can inspect the idea you rejected." },
  { id:"mechanical-opening", weak:"I love this sentence: chess takes time.", preferred:"My fastest chess move usually happens when I see two good ones. The clock speeds up just as the choice gets harder." },
  { id:"relabelled-list", weak:"Three study methods: read twice, reread, and read again.", preferred:"Read to recognize the argument. Close the book to see what you can retrieve. Reopen it to find the specific omission." },
  { id:"invented-quote", weak:"The garden instructor said, ‘Every seed needs exactly seven minutes of light.’", preferred:"The note records a difference in light exposure. It gives neither the instructor’s words nor an exact duration." },
  { id:"repeated-subject", weak:"A new guide to better spacing between plants.", preferred:"Explain why the same spacing can protect access for one gardener and hinder it for another." },
  { id:"false-cross-source", weak:"Two independent notes discovered the same thing.", preferred:"The two entries describe one observation. Use them together to explain what happened and leave replication as an open question." },
  { id:"unsupported-learning", weak:"The revision removes the lecture. You should study harder.", preferred:"A useful revision replaces the instruction with a choice the reader can recognize in their next study session." },
  { id:"page-head", weak:"Status: recorded\nSource: https://example.test/fixture\n| 08:30 | $50 | 21 |", preferred:"A gardener who waters both trays on a fixed schedule loses the chance to notice that one dries sooner. Checking the soil first changes the decision about which tray needs water." },
  { id:"decision-consequence", weak:"Time your practice. Timing is important.", preferred:"Timing each chess exercise made me favor the ones I could finish quickly. Recording where I got stuck would change which position I practice tomorrow." },
] as const;
