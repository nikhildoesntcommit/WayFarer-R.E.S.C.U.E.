/**
 * Worked examples for the on-device model, by the kind of finding: a card with other figures from another place, and what
 * an adviser would say to it. The model is given the ones of the same kind first and one of another kind after them, so
 * that it learns how to argue and not which sentence to repeat. Never shown.
 */
export interface Card {
  topic: string;
  /** what was measured and what the tests gave: a short label and its value */
  data: [label: string, value: string][];
  /** what follows from it, in a few words */
  shows: string;
  /** what can be done, in a few words */
  todo: string;
}

const e = (topic: string, data: [string, string][], shows: string, todo: string, say: string): { card: Card; say: string } => ({ card: { topic, data, shows, todo }, say });

export const EXAMPLES: Record<string, { card: Card; say: string }[]> = {
  doorsVain: [
    e('doors', [['now', '95 s'], ['Exit D wider', '94 s'], ['people set off after', '41 s']], 'the slow start costs the time, not the doors', 'a clear alarm and a drill, no building work',
      'Leave the doors alone. Making Exit D wider would only turn 95 seconds into 94, because most of the time is already gone when people start walking: they take 41 seconds to set off. A clear alarm and a drill will do far more for you.'),
    e('doors', [['now', '133 s'], ['Exit K wider', '131 s'], ['next queue', 'the stairs']], 'the queue only moves to the stairs', 'no money for Exit K, let the floors leave in turn',
      'Do not spend money on Exit K. It looks like the obvious fix, but a wider door there saves you 2 of 133 seconds, because the same crowd is held up again at the stairs. Let the floors leave in turn instead, and that queue never forms.'),
    e('doors', [['now', '104 s'], ['Exit L wider', 'no difference'], ['people set off after', '52 s']], 'the slow start costs the time, not the doors', 'a clear alarm and a drill, no building work',
      'Leave Exit L as it is: with a wider one it would still take 104 seconds. The slow start costs the time, not the doors, because people take 52 seconds to set off. Spend nothing on building work, a clear alarm and a drill will do far more for you.'),
    e('doors', [['now', '97 s'], ['Exit C wider', '95 s'], ['next queue', 'the door of Lab 12']], 'the queue only moves to the door of Lab 12', 'no money for Exit C, let the rooms leave in turn',
      'Do not spend money on Exit C. A wider door there saves you 2 of 97 seconds, because the same people then queue at the door of Lab 12. Let the rooms leave in turn instead, and that queue never forms.'),
    e('doors', [['now', '71 s'], ['the door of Office 5 wider', 'no difference'], ['next queue', 'the door of Office 9']], 'the queue only moves to the door of Office 9', 'no money for the door of Office 5, let the rooms leave in turn',
      'Do not spend money on the door of Office 5. With a wider one it would still take 71 seconds, because the same people then queue at the door of Office 9. Let the rooms leave in turn instead, and that queue never forms.'),
    e('doors', [['now', '83 s'], ['the door of Lab 3 wider', 'no difference'], ['people set off after', '34 s']], 'the slow start costs the time, not the doors', 'a clear alarm and a drill, no building work',
      'Leave the door of Lab 3 as it is: with a wider one it would still take 83 seconds. The slow start costs the time, not the doors, because people take 34 seconds to set off. A clear alarm and a drill will do far more for you.'),
  ],
  doorsSeries: [
    e('two doors', [['now', '190 s'], ['Exit E wider', '185 s'], ['Exit E and the door of Room 40 both wider', '142 s']], 'the two doors are on the same way, so the queue moves from one to the next', 'widen both or neither',
      'Widening Exit E on its own would be money wasted: you would go from 190 seconds to 185. People who get through one door sooner just queue at the next, because the door of Room 40 is on the same way out. Do both and everyone is out in 142 seconds. If you cannot do both, do neither.'),
  ],
  doorsSide: [
    e('two exits', [['now', '150 s'], ['Exit P wider', '131 s'], ['Exit P and Exit Q both wider', '104 s']], 'each exit has its own queue, and the slower one decides when the last person is out', 'treat both exits alike',
      'Your building empties only as fast as its slower exit. Make Exit P wider and you gain a little, 131 seconds instead of 150, but then the queue at Exit Q decides. Widen both and you are down to 104 seconds, so plan the work for both together.'),
  ],
  doorsKey: [
    e('the door that decides', [['now', '210 s'], ['Exit M wider', '148 s'], ['a practised drill', '203 s']], 'Exit M sets the pace for the whole building', 'Exit M first, before anything else',
      'One door decides everything here: Exit M. Make it half as wide again and 210 seconds becomes 148, while a practised drill would only bring you to 203. If you have money for one change, spend it on that door.'),
  ],
  start: [
    e('setting off', [['now', '88 s'], ['a practised drill', '64 s'], ['Exit H wider', '85 s']], 'the seconds before anyone moves are worth more than building work', 'a drill, bags stay behind',
      'The cheapest seconds are the ones before anyone moves. With a practised drill you would be down from 88 seconds to 64, and no builder can give you that: a wider Exit H saves only 3. So practise, and teach people to leave their bags where they are.'),
    e('setting off', [['now', '120 s'], ['staff send people out at once', '71 s']], 'most of the time is lost before anyone moves', 'staff who go from room to room',
      'You lose most of your time before anybody has taken a step. If staff sent people out at once, everyone would be outside after 71 seconds instead of 120. Decide who goes from room to room when the alarm rings, and give them that job by name.'),
    e('setting off', [['now', '76 s'], ['a practised drill', '61 s'], ['Exit T wider', '72 s']], 'most of the time is lost before anyone moves', 'a drill, bags stay behind',
      'You lose most of your time before anybody has taken a step. With a practised drill 76 seconds would become 61, but with a wider Exit T it would still take 72. So practise, and teach people to leave their bags where they are.'),
    e('setting off', [['now', '134 s'], ['a practised drill', '110 s']], 'most of the time is lost before anyone moves', 'a drill, bags stay behind',
      'Most of the time is lost before anyone moves. With a practised drill you would be down from 134 seconds to 110, and it costs you nothing. So practise, and teach people to leave their bags where they are.'),
    e('setting off', [['now', '240 s'], ['everyone awake already', '25 s']], 'most of the time is lost before anyone moves', 'staff who go from room to room',
      'It is the waking up that takes the time. If everyone were awake already, they would be outside after 25 seconds instead of 240. Decide who goes from room to room when the alarm rings, and give them that job by name.'),
    e('setting off', [['now', '5.5 minutes'], ['everyone awake already', '38 s']], 'most of the time is lost before anyone moves', 'staff who go from room to room',
      'You lose most of your time before anybody has taken a step. If everyone were awake already, they would be outside after 38 seconds instead of 5.5 minutes. Decide who goes from room to room when the alarm rings, and give them that job by name.'),
    e('setting off', [['now', '72 s'], ['everyone sets off at once', '63 s']], 'the seconds before anyone moves are worth more than building work', 'a drill, bags stay behind',
      'The seconds before anyone moves are worth more than building work. If everyone set off at once, 72 seconds would become 63. So practise, and teach people to leave their bags where they are.'),
  ],
  startVain: [
    e('a quicker start', [['now', '240 s'], ['a practised drill', '232 s'], ['time in the queue', '96 s']], 'whoever sets off sooner only joins the queue sooner', 'let the rooms leave in turn',
      'A quicker start will not save you here. People who jump up at once reach the queue at once, and there they stand for 96 seconds anyway, so 240 seconds only becomes 232. What helps is letting the rooms leave in turn, so that fewer people arrive at the same moment.'),
  ],
  know: [
    e('the door people know', [['now', '119 s'], ['everyone knows every exit', '84 s'], ['people who use Exit K', '112']], 'many go back to the door they came in by and queue there', 'exit signs that can be seen from every seat, staff who point the way',
      'People leave the way they came in. 112 of them queue at Exit K while the other doors stand open, and that costs you time: if everyone knew every exit it would take 84 seconds instead of 119. Put up exit signs that can be seen from every seat, and have staff point the way.'),
    e('the door people know', [['now', '146 s'], ['everyone knows every exit', '128 s'], ['people who use Exit N', '205']], 'many go back to the door they came in by and queue there', 'exit signs that can be seen from every seat, staff who point the way',
      'Your other exits are easy to overlook. Visitors go back to the door they came in by, so 205 people end up at Exit N, and it takes 146 seconds where 128 would do. Clear signs help, but a person who points to the nearest exit helps more.'),
    e('the door people know', [['now', '103 s'], ['everyone knows every exit', '82 s'], ['people who use Exit R', '96']], 'many go back to the door they came in by and queue there', 'exit signs that can be seen from every seat, staff who point the way',
      'Many go back to the door they came in by. That puts 96 people at Exit R, and it takes 103 seconds. If everyone knew every exit it would take 82 seconds. Put up exit signs that can be seen from every seat, and have staff point the way.'),
  ],
  crowd: [
    e('how full it is', [['now', '112 s with 260 people'], ['a quarter fewer people', '88 s']], 'the doors have too many people to pass at once', 'let the groups leave in turn',
      'It is the size of the crowd that costs you time. With a quarter fewer people everyone would be out in 88 seconds instead of 112, so the doors simply have too many to pass at once. Let your groups leave in turn and the queue will never get that long.'),
    e('how full it is', [['now', '175 s with 540 people'], ['a quarter fewer people', '134 s']], 'every extra person adds to the queue', 'a limit on the number inside',
      'You are at the point where every extra person makes the wait longer. Take a quarter of the people away and 175 seconds drops to 134. Set a limit for the room and count people in, because with more than 540 it will only get slower.'),
    e('how full it is', [['now', '118 s with 330 people'], ['a quarter fewer people', '97 s']], 'the doors have too many people to pass at once, and 70 of them are packed dangerously tight', 'let the groups leave in turn',
      'It is too full to be safe. The doors have too many people to pass at once, and 70 of them are packed dangerously tight. With a quarter fewer people everyone would be out in 97 seconds instead of 118, so let your groups leave in turn.'),
    e('how full it is', [['now', '92 s with 210 people'], ['a quarter fewer people', '75 s']], 'the doors have too many people to pass at once', 'a limit on the number inside',
      'It is the size of the crowd that costs you time. The doors have too many people to pass at once: with a quarter fewer people everyone would be out in 75 seconds instead of 92. Set a limit for the room and count people in.'),
    e('how full it is', [['now', '126 s with 480 people'], ['a quarter fewer people', '102 s']], 'the doors have too many people to pass at once, and 95 of them are packed dangerously tight', 'a limit on the number inside',
      'It is too full to be safe. The doors have too many people to pass at once, and 95 of them are packed dangerously tight. With a quarter fewer people everyone would be out in 102 seconds instead of 126. Set a limit for the room and count people in.'),
  ],
  roomy: [
    e('room to spare', [['now', '58 s with 40 people'], ['a quarter fewer people', '58 s']], 'nobody is in anybody else’s way', 'no need to limit the numbers because of the exits',
      'Your exits have room to spare. Even with a quarter fewer people it would still take 58 seconds, which tells you that nobody is waiting for anybody else. You do not have to turn people away because of the doors.'),
  ],
  lose: [
    e('losing an exit', [['now', '70 s'], ['Exit F (on the left) blocked', '155 s'], ['people Exit G must pass', '64']], 'the building leans on Exit F', 'one drill with Exit F closed, keep it clear',
      'You depend on Exit F more than you may think. If it were blocked, all 64 people would have to squeeze through Exit G, and 70 seconds would become 155. Try one drill with Exit F closed, so that everybody knows the other way, and make sure nothing is ever left in front of it.'),
    e('losing an exit', [['now', '96 s'], ['Exit R (beside the kitchen) blocked', '141 s'], ['people who use Exit R', '88']], 'the other exits fill up', 'one drill with Exit R closed',
      'Think about the day Exit R cannot be used. It sits beside the kitchen, 88 people count on it, and without it 96 seconds turns into 141 because the other exits fill up. Close it for one drill, so that people have tried another way before they need one.'),
    e('losing an exit', [['now', '162 s'], ['Exit H (at the top) blocked', '240 s'], ['people who use Exit H', '215']], 'the other exits fill up', 'one drill with Exit H closed, keep it clear',
      'You depend on Exit H more than you may think. 215 people use it, and if it were blocked, 162 seconds would become 240 because the other exits fill up. Try one drill with Exit H closed, so that everybody knows the other way, and make sure nothing is ever left in front of it.'),
    e('losing an exit', [['now', '88 s'], ['Exit M (beside Office 20) blocked', '162 s'], ['people Exit N must pass', '90']], 'the building leans on Exit M', 'one drill with Exit M closed, keep it clear',
      'The building leans on Exit M. If it were blocked, all 90 people would have to squeeze through Exit N, and 88 seconds would become 162. Try one drill with Exit M closed, so that everybody knows the other way, and keep it clear.'),
  ],
  loseTrap: [
    e('losing an exit', [['Exit S blocked', '35 people do not get out']], 'they have no second way', 'a second way out for them',
      'There is one thing here that should not wait. If Exit S is blocked, 35 people do not get out at all, because they have no second way. Give them one, even if it is only a door into the next room.'),
  ],
  loseFine: [
    e('losing an exit', [['now', '102 s'], ['Exit T blocked', '106 s']], 'the other exits can take its people', 'show people every exit',
      'You can lose Exit T and still get everyone out in good time: 106 seconds instead of 102. The other exits have room for its people. That only works if people know those exits, so walk them through each one once a year.'),
  ],
  shut: [
    e('a blocked exit', [['blocked in this test', 'Exit U'], ['people through Exit V', '140']], 'Exit V has to take them all', 'check Exit U every morning',
      'This is what a locked door costs you. With Exit U blocked, Exit V has to take all 140 people. Check Exit U every morning before the first person comes in, so that this stays a test.'),
  ],
  only: [
    e('the only exit', [['ways out', 'only Exit W'], ['people inside', '85']], 'a fire beside it or a jammed lock traps everyone', 'a second exit, far from the first',
      'All 85 people depend on one door. If a fire starts beside Exit W, or its lock jams, nobody can leave, and no drill can change that. A second exit, as far from the first as you can put it, is the one thing worth building here.'),
  ],
  onlySmall: [
    e('the only exit', [['ways out', 'only Exit X'], ['people inside', '6']], 'if it is not free, nobody can leave', 'nothing in front of it, ever',
      'For 6 people one door is enough, as long as it opens. Exit X is the only way out, so whatever stands in front of it stands between everyone and the outside. Keep that spot empty, always.'),
  ],
  route: [
    e('a better route', [['now', '118 s'], ['Hall 20 leaves by Exit Y', '97 s']], 'Exit Y has room while the other exit is crowded', 'a sign from Hall 20 to Exit Y',
      'You can win 21 seconds with a sign. If the people in Hall 20 left by Exit Y, it would take 97 seconds instead of 118, because that exit has room while the other one is crowded. Put the sign up and walk them through it once.'),
  ],
  routeBad: [
    e('another route', [['now', '66 s'], ['Hall 30 leaves by Exit Z', '119 s']], 'Exit Z is quiet but cannot take more', 'leave the routes as they are',
      'It is tempting to send Hall 30 to the quiet Exit Z, but do not. That door cannot take more people, and 66 seconds would become 119. The way people choose by themselves is the better one, so leave the routes as they are.'),
  ],
  lastWait: [
    e('the last ones out', [['Lab 50 empty after', '104 s'], ['Lab 60 empty after', '71 s'], ['queueing, each person from Lab 50', '38 s']], 'they reach the queue when it is longest', 'let Lab 50 leave first',
      'Lab 50 is last, and not because it is far away. Its people reach the queue when it is longest and stand there for 38 seconds, so they are out after 104 seconds while Lab 60 is empty after 71. Let Lab 50 leave first and see in a drill how much it brings.'),
  ],
  lastWalk: [
    e('the last ones out', [['Studio 7 empty after', '92 s'], ['Studio 2 empty after', '60 s'], ['walk, each person from Studio 7', '34 s']], 'distance decides it, no door can change that', 'keep their way clear, warn them first',
      'For Studio 7 it is the distance that counts. People there walk for 34 seconds and are out after 92, while Studio 2 is empty after 60. No door can shorten that way, so keep it clear and make sure they are warned first.'),
  ],
  lastReact: [
    e('the last ones out', [['Room 81 empty after', '77 s'], ['Room 84 empty after', '49 s'], ['setting off, each person in Room 81', '46 s']], 'they start late, they are not farther away', 'check that the alarm is heard in Room 81',
      'Room 81 is not farther away, it simply starts late. People there need 46 seconds to set off, so the room is empty after 77 seconds while Room 84 is empty after 49. Stand in Room 81 the next time the alarm is tested and listen whether you can hear it.'),
  ],
  kind: [
    e('who is slowest', [['last of the 12 older adults out after', '83 s'], ['last of the adults out after', '61 s']], 'they walk more slowly', 'places near an exit, a helper for each',
      'Your 12 older adults need the most care. The last of them is out after 83 seconds, 22 seconds behind the other adults, because they walk more slowly. Give them places near an exit, and agree now who walks with whom.'),
  ],
  chair: [
    e('wheelchair users', [['last of the 3 wheelchair users out after', '94 s'], ['Exit J is', '0.75 m wide'], ['a wheelchair needs', '0.8 m']], 'they cannot use every exit', 'widen Exit J, a helper for each',
      'Exit J shuts out 3 of your people. It is 0.75 m wide and a wheelchair needs 0.8 m, so they have to take the longer way and are out after 94 seconds. Widen that door, and until then decide who goes with them.'),
  ],
  slow: [
    e('a slow day', [['usual', '81 s'], ['a slow day', '117 s']], 'the difference is people who take long to set off', 'practise until setting off is a habit',
      'Do not plan with 81 seconds. On a slow day it takes 117, and what makes the difference is not a jam at the doors but people who take long to set off. Practise until getting up at the alarm is a habit, and the slow days will be fewer.'),
    e('a slow day', [['usual', '250 s'], ['a slow day', '7.5 minutes']], 'the difference is people who take long to set off', 'practise until setting off is a habit',
      'Do not plan with 250 seconds. On a slow day it takes 7.5 minutes, and what makes the difference is not a jam at the doors but people who take long to set off. Practise until getting up at the alarm is a habit, and the slow days will be fewer.'),
    e('a slow day', [['usual', '103 s'], ['a slow day', '128 s']], 'the difference is people who take long to set off', 'practise until setting off is a habit',
      'Some days are slower than others. Usually it takes 103 seconds, but on a slow day it is 128, and the difference is people who take long to set off. Practise until setting off is a habit.'),
    e('a slow day', [['usual', '90 s'], ['a slow day', '112 s']], 'the difference is how quickly people get through the doors', 'open every door fully, no bags beside them',
      'Do not plan with 90 seconds. On a slow day it takes 112, and the difference is how quickly people get through the doors. Open every door fully when the alarm rings, and leave no bags beside them.'),
  ],
  target: [
    e('your target', [['your target', '120 s'], ['usual', '112 s'], ['a slow day', '146 s']], 'the target is only met when all goes well', 'plan for the slow day',
      'You meet your target of 120 seconds only when all goes well. Usually it takes 112 seconds, but on a slow day it is 146. A plan has to hold on the bad day too, so look for something that brings that figure down.'),
  ],
  smoke: [
    e('smoke', [['smoke at head height in Kitchen 90 after', '75 s'], ['last person out of Kitchen 90 after', '88 s']], 'the last people have to breathe the smoke', 'empty that room first, a smoke alarm in it',
      'In Kitchen 90 the smoke wins. It is down to head height after 75 seconds, and the last person leaves that room after 88, so somebody has to walk through it. Put a smoke alarm in there, and make it the first room to be emptied.'),
    e('smoke', [['smoke at head height in Store 91 after', '140 s'], ['last person out of Store 91 after', '52 s']], 'they are out well before the smoke', 'keep the door of that room free',
      'You have time on your side in Store 91. Its last person is out after 52 seconds, long before the smoke comes down to head height at 140. That margin is only there while the door is free, so keep it that way.'),
    e('smoke', [['smoke at head height in Hall 92 after', '96 s'], ['last person out of Hall 92 after', '81 s']], 'they get out just ahead of the smoke, any delay puts them in it', 'empty that room first, a smoke alarm in it',
      'It is close in Hall 92. The last person is out after 81 seconds, and the smoke is down to head height after 96. They get out just ahead of the smoke, and any delay puts them in it. Put a smoke alarm in there, and make it the first room to be emptied.'),
  ],
  left: [
    e('people who do not get out', [['do not get out', '14 of 120'], ['with an earlier alarm', '2']], 'the time before anyone moves costs lives', 'sound the alarm sooner',
      'This is the finding that matters most: 14 of your 120 people do not get out. With an earlier alarm it would be 2, so it is the time before anyone moves that costs lives, not the way out. Make sure the alarm goes off by itself, and practise leaving at once.'),
    e('people who do not get out', [['do not get out', '9 of 75'], ['cannot reach an exit from', 'Office 70']], 'no door leads from there to a way out', 'a door for Office 70',
      'In your plan 9 of 75 people cannot leave at all. They are in Office 70, and no door leads from there to a way out. Look at the plan first, in case a door is missing on it. If it is right, that room must not be used until it has one.'),
  ],
  // ---- regions ----
  wait: [
    e('the price of waiting', [['still in danger when it arrives', '40,000 people'], ['if people wait twice as long', '95,000 people'], ['if they leave twice as soon', '12,000 people']], 'how soon people leave decides it, not how far they go', 'the order to leave with the first warning',
      'Every hour of waiting is paid for in people. As it stands, 40,000 are still in danger when it arrives; if they waited twice as long it would be 95,000, and if they left twice as soon only 12,000. Give the order to leave with the first warning, even if some people think it is too early.'),
    e('the price of waiting', [['still in danger when it arrives', '2,400 people'], ['if people wait twice as long', '61,000 people'], ['if they leave twice as soon', 'nobody']], 'how soon people leave decides it, not how far they go', 'the order to leave with the first warning',
      'There is little time to lose. 2,400 people are still in danger when it arrives, and if everybody waited twice as long it would be 61,000. If they left twice as soon, nobody would still be there, so give the order to leave with the first warning and do not wait to be certain.'),
  ],
  early: [
    e('what decides the time', [['now', '16.0 hours'], ['people set off twice as quickly', '9.5 hours'], ['roads carry twice the traffic', '15.6 hours']], 'the hours before people set off matter more than the roads', 'warnings that reach every home',
      'New roads would hardly help you. With twice the traffic on them it would take 15.6 hours instead of 16.0, but if people set off twice as quickly it would be 9.5 hours. The time is lost at home, not on the way, so put the effort into warnings that reach every home.'),
    e('what decides the time', [['now', '12.4 hours'], ['people set off twice as quickly', '7.1 hours'], ['roads carry twice the traffic', 'no difference']], 'the hours before people set off matter more than the roads', 'warnings that reach every home',
      'The roads are not the problem. If they carried twice the traffic it would make no difference, but if people set off twice as quickly it would take 7.1 hours instead of 12.4. The hours go by at home, before anybody leaves, so put the effort into warnings that reach every home.'),
  ],
  meet: [
    e('what decides the time', [['now', '16.0 hours'], ['people set off twice as quickly', '9.5 hours'], ['roads carry twice the traffic', '15.6 hours']], 'the hours before people set off matter more than the roads', 'meeting places and routes agreed with every ward',
      'New roads would hardly help you. With twice the traffic on them it would take 15.6 hours instead of 16.0, but if people set off twice as quickly it would be 9.5 hours. After an earthquake people wait because they do not know where to go, so agree a meeting place and a route with every ward beforehand.'),
    e('what decides the time', [['now', '12.4 hours'], ['people set off twice as quickly', '7.1 hours'], ['roads carry twice the traffic', 'no difference']], 'the hours before people set off matter more than the roads', 'meeting places and routes agreed with every ward',
      'The roads are not the problem. If they carried twice the traffic it would make no difference, but if people set off twice as quickly it would take 7.1 hours instead of 12.4. The hours go by while families look for each other, which a meeting place agreed with every ward would save.'),
  ],
  roads: [
    e('what decides the time', [['now', '30.0 hours'], ['people set off twice as quickly', '28.5 hours'], ['roads carry twice the traffic', '17.0 hours']], 'the roads are full, an early start only starts the jam earlier', 'both sides of the main roads out of the area',
      'Here the roads are the limit. Even if people set off twice as quickly it would take 28.5 hours, because they would only reach the traffic jam sooner. With twice the traffic on the roads it would be 17.0 hours instead of 30.0, so let both sides of the main roads run out of the area.'),
    e('what decides the time', [['now', '18.2 hours'], ['people set off twice as quickly', '17.4 hours'], ['roads carry twice the traffic', '10.6 hours']], 'the roads are full, an early start only starts the jam earlier', 'both sides of the main roads out of the area',
      'People are ready to go long before the roads can take them. An early start would save less than an hour, since 17.4 hours is nearly the same as 18.2. Twice the traffic on the roads would bring it down to 10.6 hours, and the way to get that is to use both sides of the main roads out of the area.'),
    e('what decides the time', [['now', '26.0 hours'], ['people set off twice as quickly', '24.6 hours'], ['roads carry twice the traffic', '19.5 hours']], 'the roads are full, an early start only starts the jam earlier', 'both sides of the main roads out of the area',
      'The roads are full, and an early start only starts the jam earlier. If people set off twice as quickly it would take 24.6 hours instead of 26.0, but with twice the traffic on the roads it would be 19.5 hours. So let both sides of the main roads run out of the area.'),
  ],
  cutoff: [
    e('people who are cut off', [['cut off by blocked roads', '18,000 of 900,000 people']], 'nobody can drive to them, no shelter helps them', 'tents, water and first aid in every ward',
      'For 18,000 people no shelter is any use, because every road they could take is blocked and nobody can drive to them either. They will depend on what is already there. Store tents, water and first aid in every ward now, not only in the big shelters.'),
    e('people who are cut off', [['cut off by blocked roads', '3,200 of 410,000 people']], 'nobody can drive to them, no shelter helps them', 'tents, water and first aid in every ward',
      'Rescue will not reach everybody on the first day. 3,200 of the 410,000 people live behind blocked roads, where no car can go in or out. What they have in their own ward is all they will have, so put tents, water and first aid there beforehand.'),
  ],
  noroad: [
    e('people without a road', [['no open road out', '7,000 of 350,000 people']], 'a warning alone cannot get them out', 'boats, or shelter where they are',
      'A warning will not be enough for 7,000 people, because no road out is open to them. They need boats, or a safe building where they are. Find out now which villages these are, while there is still time to prepare.'),
    e('people without a road', [['no open road out', '26,000 of 900,000 people']], 'a warning alone cannot get them out', 'boats, or shelter where they are',
      'Telling people to go is no use where there is no way to go. That is so for 26,000 of the 900,000 people here. Bring boats to them before the roads close, or choose strong buildings in their own villages where they can wait it out.'),
    e('people without a road', [['no open road out', '9,400 of 1,210,000 people']], 'a warning alone cannot get them out', 'boats, or shelter where they are',
      'A warning alone cannot get everybody out. 9,400 of the 1,210,000 people have no open road out. They need boats, or a safe building where they are. Find out now which villages these are, while there is still time to prepare.'),
  ],
  stayed: [
    e('people who do not leave', [['stay at home although it is not safe', '210,000 of 480,000 people']], 'a warning only helps those who trust it and can go', 'neighbours and ward workers who go from door to door',
      'A warning on the radio will not move everybody. 210,000 of the 480,000 people who ought to go stay at home, because they do not trust the warning or will not leave the house and the animals. Neighbours and ward workers who go from door to door can change more minds than another siren.'),
    e('people who do not leave', [['stay at home although it is not safe', '36,000 of 90,000 people']], 'a warning only helps those who trust it and can go', 'neighbours and ward workers who go from door to door',
      'Your largest group in danger is the people who never set off. 36,000 of 90,000 stay at home, and a warning only helps those who trust it and can go. Send people they know from door to door, early enough to help whoever cannot walk.'),
  ],
  local: [
    e('shelter close to home', [['only need a sound building nearby', '60% of those who must leave']], 'they never use the main roads', 'check which schools and halls would stand',
      'Most of the help can be close to home. 60% of those who must leave only need a sound building nearby, and never touch the main roads. So go through your schools and halls now, find out which would stand, and keep their keys at hand.'),
    e('shelter close to home', [['only need a sound building nearby', '82% of those who must leave']], 'they never use the main roads', 'check which schools and halls would stand',
      'Few people have to go far. For 82% of those who must leave, a strong building in their own town is enough, which also keeps them off the main roads. The question is which buildings are strong enough, so have an engineer check the schools and halls this month.'),
    e('shelter close to home', [['only need a sound building nearby', '47% of those who must leave']], 'they never use the main roads', 'check which schools and halls would stand',
      'For 47% of those who must leave, a sound building nearby is enough. They never use the main roads. So check now which schools and halls would stand, and keep their keys at hand.'),
  ],
  shelterFull: [
    e('the shelters', [['people in Rampur', '52,000, every place taken'], ['more than 4 hours from a free place', '9,000 people']], 'there are places enough, but not where people arrive', 'more places near Rampur',
      'You have enough places in all, but not where people arrive. Rampur fills up with 52,000 people, and 9,000 then have to drive for more than 4 hours to find a free place. Open more places near Rampur before you add any elsewhere.'),
    e('the shelters', [['people in Sitapur', '8,400, every place taken'], ['more than 4 hours from a free place', '51,000 people']], 'there are places enough, but not where people arrive', 'more places near Sitapur',
      'The free places are in the wrong towns. Sitapur is full with 8,400 people, and for 51,000 others the nearest free place is more than 4 hours away. A few more halls opened near Sitapur would do more good than large camps far from the area.'),
    e('the shelters', [['people in Rampur', '310,000, every place taken'], ['more than 4 hours from a free place', '2,700,000 people']], 'there are places enough, but not where people arrive', 'more places near Rampur',
      'There are places enough, but not where people arrive. Rampur is full with 310,000 people, and for 2,700,000 others the nearest free place is more than 4 hours away. Open more places near Rampur before you add any elsewhere.'),
  ],
  shelterNone: [
    e('the shelters', [['find every shelter full', '30,000 people']], 'there are not enough places', 'more shelters outside the danger',
      'Getting people out is only half the work. 30,000 of them reach safety and find every shelter full. You need more places outside the danger, so look for schools, stadiums and halls there that could open at short notice.'),
    e('the shelters', [['find every shelter full', '4,500 people']], 'there are not enough places', 'more shelters outside the danger',
      'The shelters run out before the people do. 4,500 of them would arrive safely and then have nowhere to sleep. Agree now with colleges and wedding halls outside the danger that they will open as shelters when the warning comes.'),
  ],
  road: [
    e('the busiest road', [['NH 90 near Rampur carries', '38% of the people on the move']], 'if it is cut, all of them need another way', 'keep it clear, plan a second road',
      'A great deal hangs on one road. NH 90 near Rampur carries 38% of the people on the move, and if it is cut, all of them need another way at the same moment. Keep trucks and roadworks off it, and decide now where the traffic would go instead.'),
    e('the busiest road', [['the road between Rampur and Sitapur carries', '64% of the people on the move']], 'if it is cut, all of them need another way', 'keep it clear, plan a second road',
      'Most of the plan rests on the road between Rampur and Sitapur, which 64% of the people on the move use. One fallen tree or broken lorry there would stop them all. Post police and a tow truck along it, and sign a second road before it is needed.'),
    e('the busiest road', [['the road between Sitapur and Rampur carries', '17% of the people on the move']], 'if it is cut, all of them need another way', 'keep it clear, plan a second road',
      'The busiest road is the one between Sitapur and Rampur. It carries 17% of the people on the move, and if it is cut, all of them need another way. Keep it clear, and plan a second road before it is needed.'),
  ],
};
