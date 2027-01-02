# Changelog

## v3.7.52

### Added
- **The realistic look** (Layers → Look, off unless switched on). Asked
  for on 2 January 2027: "HDRI sky, water shader, planar reflection,
  texture, soft shadow, ambient occlusion, particles, volumetric light,
  path tracing and colour grade, and ships and flights more realistic".
  A three.js view drawn inside the map (a MapLibre custom layer), its
  camera matched to MapLibre's own to a hundredth of a pixel (checked
  against MapLibre's camera code in the tests, and against the running
  map in the browser tests):
  - **Sky:** the physically based sky (three.js's Preetham sky) drawn in
    high dynamic range for the sun's real position over the map centre at
    the time chosen (now, sunrise, morning, noon, golden hour, sunset or
    night), with clouds as the weather report at the place says, stars
    after dark and a city's glow on the horizon. The same sky, as an
    environment map (the HDRI), lights everything and is what glass and
    water reflect. How much light it gives is read back from the graphics
    chip, and the picture's exposure adapts to it, partly, as a camera's
    would: a sunset still looks like a sunset.
  - **Water:** where OpenStreetMap's standard map shows water (read from
    its tiles pixel by pixel, lettering on the water closed over), a
    physically based surface with moving ripples, a planar reflection of
    the city and sky, the colour of the map below it, and foam along the
    shore.
  - **Buildings:** the same footprints and heights as the 3D view, with
    windows, balconies and roofs with water tanks drawn by code (no
    downloaded images), picked by what OpenStreetMap says each building is
    (the server now sends building=* and building:levels, so windows are a
    floor apart where the floors are mapped), lit windows at night, soft
    shadows from the real sun, and shade at the foot of walls.
  - **The map as the ground:** MapLibre's own map, lit by the same sun,
    shadows falling on it, fading into the haze at the horizon. It keeps
    its own colours under the reference day's light (no tone curve on it),
    so roads and labels stay readable; at night it stays readable by
    moonlight.
  - **After the scene:** screen-space ambient occlusion, light shafts from
    the sun between buildings, the haze of distance coloured by the sky,
    bloom, and a colour grade (natural, cinematic, warm and golden, vivid,
    black and white).
  - **Ships and planes in 3D:** container ships with their boxes, ferries,
    sailboats and speedboats, and an airliner in the fictional "maNOWj
    Air" colours, where Ships & planes puts them (the flat drawings stay,
    unseen, so a tap still toots or waggles), with wakes spreading at
    Kelvin's angle, spray off a fast boat's bow, contrails and navigation
    lights. Still decoration, not real ships or flights.
  - **Path-traced photo:** a still picture of the view made by tracing
    light as it bounces (three-gpu-pathtracer, MIT licence), in its own
    canvas, getting cleaner pass by pass, to save as a PNG. Its walls are
    plain (the windows are in the live view).
  - **Quality:** four levels, one picked for the device (a phone gets a
    light one), stepping down by itself while frames are slow, with the
    frames a second measured on the device shown under the switch. The 3D
    engine loads only when the look is first switched on: the map costs
    nothing more for anyone who never does. Needs WebGL 2; where the
    browser gives the map only WebGL 1, it says so and leaves the map as
    it was.

## v3.7.51

### Added
- **Road problems during a trip.** The Directions panel lists the live
  closures, road works, accidents and queues on a route, and the roads
  mapped as being built, and draws them on the map; but it closes when
  navigation starts, and the list and the red and amber stretches on the
  map went with it. The navigation banner now asks for them itself (the
  same answer the panel had, asked again every two minutes), keeps them
  drawn on the map, and says the next one ahead within 5 km: "Queue in
  200 m, adds about 4 min", "Road closed in 1.2 km", or "Road being built
  in 800 m (mapped as being built, not live)". A new route during the trip
  is checked again.

### Fixed
- **The traffic line under a driving time says what the time includes.**
  On the first live check of v3.7.49 (HITEC City to Punjagutta at midday)
  TomTom's time was 22 min against 17 min on empty roads, with no jams, and
  the line said "Traffic is moving freely on this route right now". TomTom's
  time has two kinds of traffic in it: the usual traffic for the hour, and
  the delay from jams or incidents on the roads now. The line spoke only of
  the second. It now says how much the traffic adds against empty roads, and
  how much of it is jams or incidents ("Includes about 13 min for traffic,
  against empty roads, 8 min of it from jams or incidents right now"), for
  the option picked. "Moving freely" is said only when the time is the
  empty-roads time.

## v3.7.50

3D buildings, 2 January 2027: towers drawn from their parts, and a way to
give a building its real height.

### Added
- **3D buildings drawn from their parts.** OpenStreetMap maps many tall
  buildings as an outline plus parts: a podium, a tower on top of it, a
  walkway between two blocks, each part with its own top and, when it does
  not start at the ground, its own bottom (`min_height`, or the floors left
  out below it). Only the outlines were drawn, so such a tower stood at the
  outline's height, or one floor when only the parts had heights, and a
  walkway was a wall down to the ground. Now the parts are fetched and drawn
  from their bottom to their top, and an outline with parts inside it is
  left out, as OpenStreetMap's 3D buildings scheme says. The backup from the
  map tiles (while Overpass is down) also starts raised parts at their
  bottom.
- **"Know how many floors this building has?"** On a building whose height
  is not mapped (most buildings in Hyderabad: the 3D view can only use the
  usual height for the type, or one floor), the Property panel links to the
  building on OpenStreetMap to add its floors, as it already did for a
  building whose use is not mapped. The 3D view and the panel read it from
  the building itself after the next lookup.

### Not changed
- Heights that are not mapped are still not invented: they stay the usual
  height for the type, or one floor, drawn in the paler colours and said to
  be estimates.

## v3.7.49

Directions and navigation, 2 January 2027: driving with live traffic, new
routes that start the way you are going, navigation that keeps to the
carriageway you are on, and the roads blocked near a place on the Site &
plans tab.

### Added
- **Driving directions with the traffic on the roads now.** A driving route
  now comes from TomTom, with the site's own key (the one the traffic layer
  has used since 18 December 2026): its route, its time with the traffic in
  it, the delay the traffic adds ("Includes 13 min of traffic delay right
  now (TomTom, 10:42)"), and its turn-by-turn instructions, for the fastest
  route and its alternatives. TomTom avoids roads it knows are closed. When
  TomTom cannot answer (its 2,500 free routes a day used up, down, slow, or
  no route), driving goes to the free routers as before, with the times said
  to be free-flow; after a refusal TomTom is not asked again for 15 minutes.
  Walking and cycling stay with the free routers: traffic does not change
  them, and those routers know the footpaths. The key never appears in an
  answer or a log line.
- **Roads blocked near here now**, on the Site & plans tab, between the news
  and the satellite photo: every closure, road works, queue, accident or
  flood TomTom reports within 1.5 km of the place, nearest first, in
  TomTom's words, with since when and how much road, and "Show on map". It
  shares its answers with the map's Live traffic layer, so it costs nothing
  more.

### Changed
- **A new route on the move starts the way you are going.** When navigation
  asks for a new route, it sends the direction you are moving (only while
  moving), so the route does not start on the other carriageway of a
  divided road with "make a U-turn". The free routers get it too, and are
  asked again without it if no road near the start goes that way.
- **Navigation keeps to the carriageway you are on.** After a U-turn at a
  gap in the median, the way back runs 15 to 20 m from the way out, and GPS
  ten metres out could put you on the wrong one: progress jumped a kilometre
  ahead and the U-turn was skipped. Now the first stretch of route you are
  on is where you are, and while moving the stretch going your way wins.
- **Turns are placed at their own points on the route**, not at the steps'
  rounded lengths added up, so "In 50 m" stays right at the end of a long
  trip. **The time left is worked out step by step**, each at its own pace,
  instead of one speed for the whole trip.
- **Clearer instructions from the free routers:** a road's number when it
  has no name ("Turn right onto NH65"), which side a ramp or an exit is on
  and where it is signposted to, a large roundabout's own name, "Keep right"
  at a fork, and "At the end of the road, turn left".
- The Directions panel and the navigation banner say whether the time has
  live traffic in it. The feature list shows the traffic-aware time as live
  (driving), and the privacy page names TomTom for driving routes.

## v3.7.48

Cricket Arena, 29 December 2026: challenge a friend, a share sheet on
phones, the result text out of the throw's way, and counting what the new
game pages bring in.

### Added
- **Challenge a friend.** After an innings you batted, the result screen's
  button is "Challenge a friend". It sends your result with a line such as
  "Can you beat my 154? Chase 155 in 5 overs on Normal." and a link
  (/play/cricket?chase=155&overs=5&level=normal). The link opens Cricket
  Arena with the challenge on the menu: take it and you go straight into
  that chase, in its overs and on its level, without changing your own
  saved choices. A chase you faced passes on its target; an innings with no
  target, or a match where you batted first, passes on one more than your
  score. Win by wickets, lose by runs, or tie on the score; "Try the
  challenge again" after a loss or a tie. A challenge left half-played
  resumes with its target. Nothing is stored anywhere but the link, and a
  link that doesn't add up (overs outside 2 to 20, a target no innings
  could make) offers nothing.
- **Counting what links bring in** (Google Analytics, only for visitors who
  allowed it): a game opened from a /play link, a challenge link opened,
  taken and played to the end, and every shared result, with how it was
  shared.

### Changed
- **A shared cricket result links to Cricket Arena**, not the map's home
  page, so whoever taps it lands in the game.
- **The share button opens the phone's share sheet** on a phone (WhatsApp
  is one tap away), in every game, and copies the result if the sheet
  fails. On a computer it copies, as before. A share is counted only once
  it has happened.
- **The result text moves out of the throw's way.** When the fielder throws
  the ball back to the keeper, "1 RUN" moves to the top of the picture and
  shrinks once it has been read (the top corner on a phone), in 2D and 3D,
  so the throw is seen all the way in.
- The Cricket Arena page says you can challenge a friend.

## v3.7.47

Cricket Arena, 28 December 2026: the director's close-up for milestones,
the raised bat in 2D, the throw back to the keeper, and diving catches.

### Added
- **The close-up for a fifty, a hundred or the winning runs.** The picture
  cuts from the ball in the field to the batter, and the camera zooms in on
  him as he raises his bat, holds, and pulls back out, in 2D and 3D. The
  replay of a four or a six waits until it is over. His banner sits low,
  above the score, like a TV caption, so it doesn't cover him.
- **The raised bat in 2D.** The 2D batter now celebrates too (blade to the
  sky, the other arm up, waving), as the 3D batter already did.
- **The throw back to the keeper.** After a ball is stopped in the field,
  the fielder gathers it, turns and throws it in, and the keeper takes it
  over the stumps. In 3D the camera cuts to a view from behind the fielder
  so the throw is seen all the way in; the 2D view from above shows the
  ball going back. Every throw is home before the next ball.
- **Diving catches.** A catch a long way from the nearest fielder (more
  than 9 metres) is taken diving, low and at full stretch (3D).

### Changed
- On a batter's milestone the shot's result ("FOUR!") stays off once his
  moment has had the screen.

### Fixed
- The milestone caption said "1 fours" and "1 sixes"; it now says "1 four"
  and "1 six" (and "1 ball").

## v3.7.46

Asked for 28 December 2026: get found on Google.

### Added
- **Links that open the games.** www.manowj.com/play opens maNOWj PLAY and
  www.manowj.com/play/cricket opens Cricket Arena, straight from a shared
  link or a search result. The games still sit on top of the map, as
  before; closing them leaves you on the map. Anything else under /play is
  a "page not found".
- **A page of their own for search engines.** Both addresses have their own
  title, description and readable text in the page itself: the ten games
  with a line each, and for Cricket Arena what a match has (modes, levels,
  the broadcast features, pitches and weather, the three stadiums and the
  teams). A test checks every fact on the cricket page against the game's
  own data. Both are in the sitemap and in llms.txt, with structured data
  (no ratings or reviews, because the site has none).
- **Its own picture in link previews.** A shared /play/cricket link shows a
  picture from the game on LinkedIn, WhatsApp and the like, in place of the
  site's logo card.

### Changed
- Someone who follows a link to a game is not shown the first-visit "free
  for everyone" notice over it. The notice is not marked as seen, so it
  still shows on their first visit to the map.

## v3.7.45

Asked for 28 December 2026.

### Removed
- **The office-week answers in Ask maNOWj.** The answers about people
  added for Manoj's office week (15 to 22 December 2026), and the funny
  answer for any other name, had switched off by themselves on 22 December
  as planned. Now their code is gone too, with every name in it, and the
  release notes for v3.7.19 and v3.7.20 no longer name anyone. Those
  questions go to the AI again, which keeps Manoj's private life private.
  A name typed on its own is asked as written, as for anyone else.
  Sreeja's and Seema's answers stay.

## v3.7.44

Cricket Arena, 21 December 2026: the pitch and the sky move the ball, each
kind of bowler runs in his own way, and three stadiums of our own.

### Added
- **Three stadiums**, in Settings (Match tab): Any (a different one each
  match), Pearl Bowl, Harbour Oval or Fort Ground. All three are our own
  designs. Pearl Bowl is the big two-tier bowl of dark concrete; Harbour
  Oval has low, open, sandy stands with no upper tier; Fort Ground has
  red-brick stands under a cream canopy. The 3D stadium, the 2D stands and
  the 2D view from above change with it, and the menu and the start of the
  match name it.
- **The ball moves off the pitch and in the air.** A green pitch bounces
  higher and seams about twice as much for the quicks; a dusty one keeps
  lower and turns more for the spinners; under cloud the seamers swing it.
  The ball still pitches where it would have, and the review (DRS, the
  Decision Review System) reads the same path the batter saw.
- **Each kind of bowler runs in his own way**: a quick from far back with
  long strides and a big leap, a medium-pacer from about two thirds as far,
  a spinner a few steps. All three let the ball go from the same spot, so
  the timing of every shot is unchanged.
- **The commentary calls the movement** when it beats the bat: "Seamed
  away, past the outside edge!", "Big turn! It spins past the outside
  edge."

### Changed
- The day-or-night setting is now labelled "Time", under the new Stadium
  choice.
- A match saved before today gets a stadium from its own seed when it is
  resumed.

### Fixed
- **The timing meter no longer covers the Scorecard button.** After a
  shot, the early, perfect or late meter sat on top of the Scorecard button
  at the top right. It now sits under it (and under "Pausing after this
  ball…" when that shows), on phones and computers.
- **Steadier checks on main.** The checks failed after the last three
  merges, each time on a Cricket Arena browser test: GitHub's machines draw
  the 3D stadium with no graphics card, and in real time it sometimes ran
  past the tests' limits. The match tests now play in the 2D view, with
  every assertion as before, and the 3D stadium has its own test (it loads,
  and one ball is bowled and played out) on phone and desktop.

## v3.7.43

Cricket Arena, the night of 20 December 2026: the secret life replays the
ball, a live scorecard with who's next, a new match setup screen, settings,
records and achievements, fans' and players' celebrations, the powerplay,
pitches and weather that play differently, commentary in cricket's words and
wicket replays. And nothing locked, with a secret key for the badges.

### Added
- **The secret life replays the ball.** When the secret brings your batter
  back, that ball never happened: the score, the over, his balls faced and
  the bowler's figures go back to before it, and it is bowled again.
- **A live scorecard during the match** (the Scorecard button, or C): who is
  batting and on strike, the partnership, who is in next and his role
  (batter, keeper, all-rounder, bowler), who is yet to bat, the fall of
  wickets, extras by kind, each bowler's style and who is likely to bowl
  next, and both squads.
- **Every eleven has roles and the bowlers have styles**: five batters and
  the keeper, two all-rounders, three bowlers; two quicks open, then spin
  and medium pace. The computer bowls each over in that bowler's style.
- **A new setup screen**: one panel with no scrollbar of its own, wider, in
  two columns on a computer; a prominent Resume card for a half-played
  match; "Start a new match?" before a new match replaces a saved one;
  smooth changes between Batting, Bowling and Both; team crests and colours
  for the eight league sides and ten countries (our own designs, no real
  badges); another opponent at a tap.
- **Settings**: the ground (day or night), the pitch and the weather; the
  site's sound, effects, crowd, menu music and spoken commentary; the
  picture (Auto, High, Low, 2D) and the fan cam; the timing bar, vibration
  and key hints.
- **A stadium loading screen** with the share loaded, and the simple 2D view
  one tap away if it takes more than eight seconds.
- **Records**: the last 30 matches with the scores, the margin and the
  player of the match; career figures for your side's players; and 12
  achievements, each announced as it is won (a hat-trick is one bowler's
  three wickets in a row, across his overs, as in the Laws).
- **Player of the match** on the result screen.
- **The fan cam**: after a four, a six, a wicket or a batter's milestone, a
  small picture of that side's fans in their colours, with placards and
  flags. The crowd in the stands now cheers wickets and milestones too.
- **Player celebrations**: after a wicket the fielders, the keeper and the
  slip stand up with their arms in the air; the non-striker applauds his
  partner's fifty, hundred or winning hit. In 3D and in 2D.
- **The powerplay**: the first 30% of each innings (6 overs of 20), shown as
  PP on the score bar and called when it ends. Only two fielders out, so a
  well-struck two becomes a four and a deep catch square of the wicket
  lands safe.
- **Pitches and weather that play differently and look it**: flat is easier
  for everyone; a green top quickens and seams the quicks; a dusty pitch
  turns for the spinners; overcast skies swing it for the medium-pacers.
  The pitch's colour and the sky and light change with them.
- **Commentary in cricket's words**: "Driven through the covers!", "Through
  the gate! Bowled him.", "Beaten by the turn!", "146 km/h, and he's beaten
  for pace!". And the sweep and slog sweep against spin.
- **Wicket replays**: wickets now get the side-on, slowed-down replay that
  fours and sixes had (3D).
- **The current run rate beside the required one** in a chase.

### Changed
- **Nothing is locked.** Every game, team, mode, length of match, level,
  ground and setting has always been open from the first visit. The
  achievement badges no longer show padlocks: one not won yet shows its
  icon faded and "Not yet: ...". A secret key (given to the site's owner;
  not written anywhere in the code) marks every achievement won, in the
  PLAY profile and in Cricket Arena.
- Escape now closes a dialog open inside a game first, instead of leaving
  the game; the new dialogs keep keyboard focus inside them.

## v3.7.42

An engineering audit of the whole site, 20 December 2026: two Cricket Arena
pause bugs, the browser tests on the phone screen, form errors, the admin
key check, and the setup docs.

### Fixed
- **A pause is a pause.** In Cricket Arena, pausing just as the next ball
  began opened the Paused panel, but that ball was still bowled behind it,
  with no way to play it. The pause now waits until the ball is really
  dead.
- **Resume can always be pressed.** An LBW appeal's Review / Accept card
  could sit on top of the Paused panel's Resume button. The card now hides
  while the match is paused, and the appeal comes back on Resume.
- **More time for the phone-screen cricket test.** On the CI runner, which
  draws the 3D stadium without a graphics card, it ran out of its two
  minutes. It now has four; no check was removed or loosened.
- **No more server errors from odd form fields.** Feedback, team
  applications and the AI Copilot answered 500 when a field arrived as a
  number, list or object. They now give the normal "check this field"
  answer (400).
- **The admin key check no longer leaks the key's length** through how
  long it takes to answer.

### Changed
- Two advisories in development tools fixed (ws, semver). The critical
  maplibre-gl advisory stays until a major upgrade: it can't be reached in
  this code, and a test now makes sure of that.
- Setup docs: every AI model setting, the TomTom key and the admin key.

## v3.7.41

Cricket Arena, the evening of 19 December 2026: three ways to play, 2 to
20 overs, resume, milestones and a trophy, the full scorecard, more
accurate shots and bowling, better-looking players, and a secret.

### Added
- **Three ways to play.** Batting: chase a target the computer made (its
  innings is played out ball by ball, with a real scorecard), or set a
  score with no target against par for the overs and level. Bowling:
  defend a total your side made. Both: the toss decides, as before.
- **2 to 20 overs**, any number: a stepper with quick picks for 2, 5, 10
  and 20. Wickets follow: one an over up to ten, at least three.
- **Resume.** A half-played match is kept on this device after every ball
  and offered as "Resume match" on the menu for a day. The pause button
  now says Pause (and Resume when paused), instead of a sign that read as
  stop.
- **Milestones: 50, 100, 150, 200.** A batter's fifty, hundred, 150 and
  double hundred get a banner, confetti, the crowd, and the batter raising
  his bat; the side's 50, 100, 150 and 200 get a smaller "100 UP". The
  winning runs raise the bat too.
- **Congratulations and a trophy** when you win (or beat par when you set a
  score): our own gold cup, confetti and the margin.
- **The full scorecard** on the result: a tab for each innings; every
  batter with how he was out, runs, balls, fours, sixes and strike rate;
  extras, the total and who did not bat; every bowler's overs, maidens,
  runs, wickets and economy.
- **A secret.** Your batter out? It can be undone, once a wicket at a time,
  while the wicket is still on screen. (The game doesn't say how.)

### Changed
- **Shots go where you aim them.** A swipe's own angle is where the ball
  goes, within a few degrees; with the buttons or keys the timing places
  it within that side, as a real bat does (early to the leg side of the
  arc, late to the off). It was anywhere within the side's 65 degrees.
- **Bowling accuracy is fairer.** The needle takes 2 s a round trip (was
  1.4), so the green is about an eighth of a second wide, and anywhere in
  the green is a ball that does what you planned.
- **The captain plans the bowling**: nobody can be left to bowl two overs
  in a row or past his share at the end of a long innings (a 20-over
  innings could make a bowler bowl a fifth over).
- **Players look better.** Athletic builds (fewer heavy-set bodies), calmer
  faces (softer brows and lips), sunglasses on the bowler and most fielders
  by day, and no ragged white fringe round the collar.
- The bowling prompt sits at the top, off the pitch; on a phone the
  bowler's speed sits under the corner buttons.

## v3.7.40

Cricket Arena, continued (19 December 2026): more of real cricket, a night
match, pause, and the menu's music.

### Added
- **Byes, leg-byes, run-outs, stumpings and hit wicket.** A ball that beats
  the bat can beat the keeper too (a bye, or four byes; most often off
  spin), or come off the pad when a shot was played (a leg-bye). Byes and
  leg-byes are the side's runs: not the batter's, not charged to the bowler,
  and they don't spoil a maiden. Batters going for a second or a third can
  be run out at either end, and keep the runs they completed; the bowler
  doesn't get the wicket. A batter who comes down the track to a spinner
  and misses can be stumped, and now and then one on the back foot treads
  on his stumps. As in the Laws, you can still be run out off a no-ball or a
  free hit, but not stumped. The scorecard says how ("run out (Rao)",
  "st †Pillai b Desai", "hit wicket b Desai"), and the over shows "1b",
  "4b" or "1lb".
- **A night match under the floodlights.** "Ground: Night, under lights"
  in the menu: a dark sky with a few stars, the four towers glaring, the
  stands dimmer than the field, a cooler picture with the light from high
  on the towers.
- **Pause.** The ❚❚ button (or P, or Esc) pauses between balls, as in a
  real match: pressed during a delivery, it waits for the ball to finish.
  Then Resume, How to play, Restart the match or Back to all games. Leaving
  the tab pauses too, so nobody is bowled at while you're away.
- **Menu music.** A short loop of our own (a soft pad, a plucked line, a
  light dhol) under the menu and the toss; it stops when the match starts,
  and the PLAY sound switch mutes it.
- **Picture quality.** "Picture: Auto, High, Low or 2D" in the menu. Auto
  starts sharp and steps down if the device can't keep up; High stays
  sharp; Low is the lightest for a slow phone; 2D is the simple view.
- **A loading bar** while the 3D stadium and then the players load (the
  players are about 1.5 MB), instead of simple figures turning into people
  with no word.

## v3.7.39

Asked 19 December 2026: turn the cricket game into Cricket Arena, a whole
match you bat and bowl in, with real-looking players.

### Added
- **Cricket Arena: a whole match.** maNOWj PLAY's cricket game opens on a
  menu: the number of overs (1, 2, 5, 10 or 20 a side, 2 the first time),
  the level, and your team. Then the toss: call heads or tails; the winner
  bats or bowls first. You bat one innings and bowl the other, and the
  second innings chases the first's score plus one. The result says who won
  and by how much ("by 12 runs", "by 2 wickets (5 balls left)"); a tie goes
  to a Super Over. Wickets follow the overs: 2 in a one-over match, 3 in
  two, 5 in five, all 10 in ten or twenty.
- **You bowl.** Pick the bowler (pace, medium or spin), the line (off,
  stumps or leg, as the camera shows them) and the length (yorker to
  bouncer), press BOWL, and press again as the needle crosses the green: the
  closer to the middle, the more the ball does what you asked. A loose one
  drifts in line or length, and can be a wide or a no-ball. On a keyboard:
  arrows for line and length, 1 2 3 for the bowler, Space twice.
- **The computer bats.** Its batters pick their shot for the ball (a drive
  for a full one, a pull for a short one, the defence for a good yorker),
  time it as well as the level allows, and go harder when the chase needs
  it or the overs run out.
- **Scorecards.** Under the score: the two batters (the one on strike in
  gold) with their runs and balls, and the bowler's figures (overs, maidens,
  runs, wickets). The bowler changes at the end of each over, and nobody
  bowls more than his share. The result lists each side's top batters and
  bowlers. Catches go to a named fielder or the keeper, and the run rate
  (first innings) or the required rate (chasing) is beside the score.
- **Real players.** The batters, bowler, keeper, fielders and umpire are
  human figures (MakeHuman's CC0 body, rigged to the game's poses), each a
  little different in build and height, in the team's shirt, trousers, pads,
  gloves and helmet, with names and numbers on their backs.

### Changed
- **"Cricket: Super Chase" is now "Cricket Arena"**, in the games list, the
  menu, the home page and the stadium's boards.
- **Bowlers are the tail**, as in a real side: numbers 11 to 7.

## v3.7.38

Reported 19 December 2026 with screenshots of a hazy map: "white color layer
is coming in all layers and real time incidents also not working".

### Fixed
- **The white haze over the map is gone.** With "Show real weather over the
  map" on (Settings), the whole map, its zoom buttons and the place pin were
  washed 42% towards white, on every basemap and with every layer. The
  weather's drawing surface had no fixed size, so on a screen scaled above
  100% (125% is common on Windows laptops) it grew 1.25 times bigger every
  time it resized, until the browser gave up on it and painted it solid
  white. It is now exactly the size of the map, and sits under the map's
  own buttons. The weather itself still draws: soft clouds when it's cloudy,
  rain when it rains.

### Added
- **Live incidents you can see and tap.** With Live traffic on, each road
  closure, accident, flooded road, lane closure, road works and hazard in
  view has an icon from a city view in (zoom 11), and queues from zoom 13.
  Tap one for what it is, where ("Closed, from Narayanguda Main Road to
  Himayat Nagar Street No 12"), the delay it adds, how much road, since when
  and until when; its stretch of road is drawn in red. Before, they were only
  thin red lines that looked just like the traffic colours.
- **Live incidents in the Layers panel**, under Live traffic: how many of each
  are in view, the five most important by name (tap one to go to it), what
  each icon means, and when TomTom was last asked (every five minutes).

## v3.7.37

Reported 19 December 2026 with a screenshot of Begum Bazar in Hyderabad.

### Fixed
- **The location score no longer turns unmapped shops into a low score.**
  In Begum Bazar, one of Hyderabad's busiest markets, OpenStreetMap has 188
  buildings within 250 m but not one shop, office or bus stop mapped, and
  the card read "22/100 Limited" with "High confidence". In a built-up place
  the shops, services and stops cards now say they aren't mapped yet instead
  of scoring zero, no headline score is made from what's left, and the
  confidence says Low and why. Well-mapped places score as before.
- **"Buildings with real heights" only where heights are mapped.** The 3D
  suggestion said it for every busy place; where no heights are mapped it now
  says 3D estimates them.

## v3.7.36

Reported 19 December 2026 with a photo: "Pop up got stucked and show the
real time zoom level at any where where it fits".

### Added
- **The zoom level, live, at the top of the map's buttons**: "ZOOM 12.4"
  above + and - on a computer, above the compass on a phone. It changes as
  you zoom, not only when the map stops, so you can watch it reach 12, where
  ships come. The small "z12.4" in the coordinates pill at the bottom left,
  which changed only once the map stopped and was hidden on phones, moved
  here.

### Fixed
- **The ships hint no longer sticks.** "Ships show from zoom level 12: zoom
  in on a lake or the sea" stayed in the middle of the map for as long as
  you were zoomed out. It now shows for five seconds and fades away; the same
  hint comes back only after 45 seconds.

## v3.7.35

Asked 19 December 2026: "by default ships and flight need to come if they
want they can stop".

### Changed
- **Ships & planes are on by default.** Open the map and planes fly over,
  and ships sail wherever there is water from zoom level 12 in (the map
  opens at 12 over Hyderabad, so Hussain Sagar can have boats straight
  away). Switch them off in Layers, under "Just for fun", and they stay off
  on that device next time too; switch them on again the same way. A phone
  or computer set to reduce motion still shows none.
- The hint "zoom in on a lake or the sea" now shows only to someone who
  switched ships on themselves, not to everyone who opens the map.

### Fixed
- **Ships no longer look for water while zoomed out too far for any ship.**
  Each look is a download of a map picture from OpenStreetMap; zoomed out,
  none are made now. At the opening view, having ships on costs about eight
  extra map pictures (measured in a test browser).

## v3.7.34

Asked 19 December 2026, with a picture of an IPL cricket game: "And cricket
game? And sounds and players like a real human. And it should look like a
ipl teams and real Jersey and sound effects".

The IPL's team names, badges, kits and sponsors, and real players' faces,
are trademarks and likenesses that need a licence (the game in the picture
has one), so the game has a league of its own in the same spirit.

### Added
- **The maNOWj T20 League**: eight city sides with names, colours, kit
  patterns and badges of their own: Hyderabad Pearls, Vizag Tides, Mumbai
  Monsoons, Delhi Comets, Bengaluru Bytes, Chennai Cyclones, Kolkata Kites
  and Jaipur Jewels. The team list shows the league and the ten countries
  in two groups; league sides play league sides. You start as Hyderabad.
- **Real-looking jerseys** in the 3D view: each team's pattern (pinstripes,
  waves, a sash, hexagons and so on), a shoulder yoke, side panels and a
  collar in the team's second colour, maNOWj as the shirt sponsor, the
  team's name across the chest, its badge on the left breast, and every
  player's surname and number on his back.
- **More human players**: faces with eyes, brows, nose and mouth, some with
  stubble, a beard or a moustache; ears; four hairstyles. Batters' pads now
  have ridges, and the helmet grille is see-through bars.
  The crowd in the stands wears both teams' colours.
- **Stadium sound**: a woody crack of willow on leather (a different sound
  out of the middle, off the edge and off a dead bat), the stumps clattering,
  a crowd that sounds like thousands of voices, with whistles, horns and
  clapping, an "oooh" when the ball beats the bat, dhol drums, and a short
  burst of music after every four and six. Between balls the ground murmurs
  and now and then the dhol players in the stands strike up.
- **Spoken commentary**: the commentator's line for each ball is read out by
  your phone's or computer's own voice, an Indian English one where the
  device has it. The microphone button beside the commentary line turns it
  off and on; the game's sound switch silences everything.

### Fixed
- The "in a row" streak badge no longer covers the 3D button: it sits under
  the field radar.
- Turning the game's sound off mid-match now silences the crowd murmur too.

## v3.7.33

Asked 19 December 2026: "add zoom level and after specific zoom level
boats should not be visible".

### Changed
- **Boats only from zoom level 12 in.** Zoom out past level 12 and every
  ship fades away, even in the middle of the zoom; zoom back in and they
  come again. (It was level 8, where a ship drawn at a readable size is far
  bigger than the water it is on.) The hint on the map says so: "Ships show
  from zoom level 12: zoom in on a lake or the sea". Planes still fly at any
  zoom.

## v3.7.32

Reported 18 and 19 December 2026: "ships not coming", "while zooming out
it is hanging" (a photo showed a container ship stuck on dry land after
zooming out), "waves before only good now not accurate and realistic", and
"while ships are moving waves are also not accurate and realistic".

### Changed
- **The waves are back to the look from 18 December morning** (v3.7.27),
  which you said was better: soft, lit rings in the water. The later version
  that bent the map picture under the water (v3.7.29) is gone, and with it
  the second copy of the whole map it kept.
- **Ships leave a real wake**: two arms of a V spreading at Kelvin's angle
  (about 19.5 degrees either side, as every ship's wake does), feathered
  crests, faint waves across the V, churned white water straight behind and
  a bow wave, all following the ship's turns. No more rings dropped in the
  water behind every hull. A tap on a ship still sends one ring out.

### Fixed
- **Ships no longer get stuck on land when you zoom out.** A ship is never
  drawn smaller than a readable size, so when a lake shrank to a few pixels
  the ship stayed big and sat on land, turning on the spot and piling up
  foam. Now, after the map moves, each ship is checked against the new
  view's water and fades away if it no longer fits; a ship boxed in by land
  fades away after a moment instead of spinning; new ones come where they
  fit. Ships fade in when they arrive.
- **Ships come on a city lake.** A boat used to need a twentieth of the view
  to be water before one was launched, judged from ten sample points: Hussain
  Sagar with the city round it is about that much, so ships hardly ever came,
  and zoomed out a little they never did. Now any water seen in the view is
  enough for a boat; the lookups sample more points, and a small boat may
  take a tighter spot on a small lake. Container ships still only where most
  of the view is sea.
- **A hint says where to look**: "Zoom in on a lake or the sea to see ships",
  or "Ships sail on water: move the map to a lake or the sea", while Ships &
  planes is on and no ship can sail in the view.
- **Zooming out with ships on.** Ships now hold still while the map moves and
  nothing asks about the water until it stops: every zoom level on the way
  out had meant a new set of map tiles to download for the water check, on
  top of the map's own. Those downloads now run at most four at a time, and
  a quick zoom cannot queue up a backlog.

## v3.7.31

Asked 18 December 2026: "cricket game ... need more realistic ... it need
to be more interactive" (and on 17 December: "need to get feel like real
game").

### Added
- **Cricket in 3D.** The match is now drawn in 3D: a stadium with two
  tiers of stands, a crowd that jumps, does a Mexican wave and flashes
  phones when a boundary goes, LED boards round the rope that change to
  FOUR!, SIX! or WICKET!, sightscreens, floodlights, a mown outfield and a
  worn pitch, under a sunny sky with shadows. The bowler runs in, bounds and
  bowls over the top from his own hand; fielders walk in with him; the
  keeper rises and takes the ball; the umpire signals. The batter plays a
  real stroke for each shot (a drive, a pull, a cut, a defence, a loft, or a
  leave), stepping to the ball, with the middle of the bat on the ball at
  the moment of contact.
- **Following the ball.** After a shot, a moving camera chases the ball:
  the nearest fielder runs after it, dives at the rope or takes the catch,
  the batters run between the wickets or meet mid-pitch after a boundary,
  and a six lands in the crowd under fireworks.
- **Replays of fours and sixes**, side-on and slowed down, with a REPLAY
  badge. A tap skips it.
- **3D / 2D switch** on the pitch, remembered on the device, for slower
  phones. A device without WebGL 2 keeps the 2D view, and the 3D view lowers
  its own detail (sharpness, then shadows) if the device cannot keep a
  smooth frame rate.

### How it works
- The timing, the shots and the scoring are unchanged: the 3D view draws
  the same moments the 2D view did, through a camera built to match the 2D
  one exactly, so the timing ring is still in the right place.
- The 3D part (with the three.js library) loads only when the cricket game
  opens, after the game has started drawing, so it never holds the game up.

## v3.7.30

Asked 18 December 2026: "add ships in water, flights just they are
flying ... not real data ... need to look realistic and while ship moving
ripples need to come ... more engaging".

### Added
- **Ships & planes (for fun)**, under Layers, Just for fun, and in All
  features. Decoration, and said to be so wherever it is offered. Ships are
  launched only on water with room round them for their size (container
  ships only where most of the view is water, never in a city lake), steer
  away from land before they reach it, slow in the turn, trail white foam,
  and on a computer push the water so it ripples behind them. Planes cross
  high above with a shadow on the ground and two contrails. Tap a ship and
  it toots, with a ring of ripples; tap a plane and it waggles its wings.
  Off until switched on, and hidden when the device asks for less motion.

## v3.7.29

Asked 18 December 2026: "wave need more realistic ... it need to be more
interactive".

### Changed
- **The water bends the map under it.** Where the browser has WebGL (every
  browser that can draw the map), moving the mouse over water now shows the
  map itself through the moving surface: streets, labels and satellite
  photos wobble under the ripples, with the sky's sheen on the steeper faces
  and the sun's glint on the crests. Still water is left exactly as the map
  draws it. The picked place's pin stands on the water and is never bent
  with it. Without WebGL, the light and shade from v3.7.27 are used.

## v3.7.28

Asked 18 December 2026: "not only driving, add new layer in that I need to
get real time".

### Added
- **Live traffic layer** (Layers, Live data, Live traffic; also a tile in
  All features). Every road in view is coloured by how fast traffic is
  moving now against what the road normally allows (green, yellow, orange,
  red, and dashed for closed), with jams, accidents, closures and road works
  drawn over it from a city view in. Refreshed every 2 minutes, anywhere on
  the map, not only along a route. From TomTom's raster traffic tiles,
  fetched by the site's own server so its TomTom key never reaches a
  browser, and cached at the edge for 2 minutes so many visitors looking at
  one city cost one set of tiles. Without a key the switch says so, and when
  TomTom refuses (for example its free monthly allowance is used up) the
  panel says why.

## v3.7.27

Reported 18 December 2026 with a screenshot of Hussain Sagar: "water
effect was not natural", then "borders".

### Changed
- **Water waves look like water.** The cursor drops a ring where it first
  touches the water and every 18 px after, instead of dragging a trench
  that lit up as a white lip and a dark gash. Waves spread twice as fast,
  so a sweep leaves a wake of overlapping rings, and the light is gentle
  and in the water's own colours: a sky-white sheen and a deeper blue,
  never navy.
- **The waves meet the shore where it is drawn.** On the Standard map the
  shore is read from the map's own tiles, up to street level, instead of a
  coarser copy that put it up to 15 px off, in steps. The rings now run on
  to the shore and fade over the last few pixels.

## v3.7.26

The last item of the 17 December 2026 list, "logo also not good", and
three leftovers seen in a screenshot of the live site on 18 December.

### Changed
- **New logo: a map pin with a clock face** (option A of the four drawn
  on 17 December). Where you are, and what is there now: the NOW in
  maNOWj. It is in the header, the browser tab, the home-screen and
  install icons (Android's adaptive one and the iPhone's), favicon.ico,
  the landing page and the cricket certificate. The old pin in an orbit
  ring blurred into a smudge at browser-tab size.
- **New link preview** (og-image-v4.jpg) with the new logo, under a new
  file name so WhatsApp, LinkedIn and X fetch it afresh.
- **Line icons for the last two emoji buttons:** the search box's
  location button is a crosshair, like the map's own, and "Show 3D
  buildings" has a building.
- **The seven shortcuts under the search box fit on one line** from a
  1280px laptop up, side panel open. The line icons had pushed the
  seventh (Guide) half out of sight at the edge.

### Added
- `scripts/make-brand-images.mjs` draws every icon file and the link
  preview from `public/icons/mark.svg`, in a real browser. It replaces
  `scripts/make-icons.py`, which drew a monogram retired before the orbit
  logo and would have put it back if run.
- A unit test keeps the header's logo and the icon files the same drawing,
  and checks every icon the page and the manifest name exists at the size
  it claims.

## v3.7.25

The third round of the 17 December 2026 list: "change the layout, and
icons and more interactive ai agents … people unable to understand where
the remaining features [are] and how to use, make it easy and simple and
interactive".

### Added
- **"All features".** The header button (was "All tools", a plain list of
  names) opens a picture menu of every main feature: 17 tiles in six groups
  (Find a place, Ask the AI, Check a property, Get around, Explore the map,
  Play), each saying in one line what it is for and doing it when tapped. A
  tile that needs a place uses the one picked, or the middle of the map. On
  a phone it is a three-across app grid that fits about one screen. The
  list of every tool by name is one tap on; Ctrl/Cmd+K still opens it.
- **"See everything you can do"** leads the empty side panel and the
  first-visit card, and the tour's step points at the new button.
- **AI agents ask on.** Each agent answer ends with three "Ask next"
  questions for its kind ("Hotels near here", "Where is the nearest ATM?").
  A tap opens Ask maNOWj and asks it there about the same place, answered
  from the map with real places and Directions buttons. A test checks that
  every one is a question the chat answers that way.

### Changed
- **One icon set.** The section rail, the header and the quick-action chips
  use Lucide's line icons (ISC licence) instead of emoji, which every phone
  drew differently; the open section shows its icon in a pill.
- **The map credit on a phone** folds to its (i) button five seconds after
  it shows, as the OpenStreetMap Foundation's attribution guidelines allow,
  instead of covering the basemap button until the first drag.

## v3.7.24

The second round of the 17 December 2026 list: "property intelligence and
ask manowj and make my trip and ai agents need to be accurate … location
pdf … it need to show road blockages in live and accurate".

### Fixed
- **The area report crashed** when it was closed and opened again, or
  opened before a place was picked: it called a hook after an early return,
  so React threw. A new test reads every component and hook in `src/` and
  fails on a hook called after an early return or inside an if, a loop or
  a switch.
- **"How far is Golconda Fort from here?"** was answered "I do not have data
  for Golconda Fort", and "how far is Charminar from Golconda Fort" moved the
  map. Ask maNOWj now finds both places, measures the straight line and the
  route by the asked mode, and answers with a Directions button, without the
  AI. It reads "distance to/between", "how do I get to", "directions to",
  "how long to reach", and "X ki route", "X kitna door hai", "X entha dooram".
- **Food questions.** "Where can I eat biryani near here?" now searches
  restaurants (dishes and eating words count), and places with the dish in
  their name come first; the answer says the map lists no menus.
- **Make My Trip** put two restaurants in a row (Paradise, then Domino's 10 m
  later) and a chain before local places. Meals are now one in three stops,
  local places come first, a nearby sight goes between two meals, and a stop
  you're at reads "Right here".
- **AI answers naming places from memory.** A sentence that names a place
  ("… Museum", "… Masjid", "Hotel …") that is not in the evidence, the
  question or the help is dropped, like one with an unknown number.
- **"The Charminar is 19 meters tall."** A mapped height now says it is the
  outline's height; minarets mapped as separate parts can be taller.

### Added
- **Location PDF.** "Download PDF" in the area report writes a real PDF:
  the place, its address, coordinates and Plus Code, the property and
  building height, the closest place of each kind within 1 km (also new on
  screen), what is mapped around it, the weather and air, a picture of the
  map with the place marked, and links to open it elsewhere. It works where
  printing does not (in-app browsers). jsPDF 4.2.1 loads only when asked.
  The quick action is now "PDF report".
- **Road problems on a route.** The Directions panel lists, and the map
  draws, problems on the route shown: live closures, road works, accidents,
  queues and flooding from TomTom once the site has a `TOMTOM_API_KEY`
  (TomTom's free plan; no key is set yet, and until then it says live
  closures aren't checked), and roads OpenStreetMap shows as being built,
  labelled "mapped, not live". The live check covers it.

## v3.7.23

Asked for 17 December 2026 (first round of a longer list): "in plan
outside india for travel, movies like district, redbus these apps wont be
available fix that … if any location suggest means need to get the
directions … building height it is not showing … cricket game peope unable
to play fix that one and need to get feel like real game".

### Fixed
- **Booking apps abroad.** The Travel planner offered IRCTC, redBus,
  BookMyShow and District, and "Book a ride" offered Rapido and Ola, for a
  place anywhere in the world. Both now offer the apps that work where the
  place is: the region comes from the selected place's country, then the
  browser's time zone, then India, and "Booking apps for" switches it by
  hand. Abroad that means Trainline, National Rail, Omio, Amtrak, VIA Rail,
  12Go or Rome2rio for trains; National Express, FlixBus, Greyhound, 12Go or
  Rome2rio for buses; Google showtimes, cinemas on Google Maps or Fandango
  for films; and Bolt, Lyft, Grab or Careem beside Uber for rides (Grab
  instead of Uber in Southeast Asia, where Uber no longer runs). A route
  page is prefilled only where its address scheme was checked
  (Trainline, 12Go, Rome2rio); the others open their own search and say so.
- **Building height.** With Overpass down, Property Intelligence read
  every building from the map tiles as one floor, 3.2 m (assumed), although
  the tiles carry its height (59 m at Wave Rock). It now shows "About 59 m
  (from the map's building data)". A mapped height or mapped floors still
  come first, and the tiles' 5 m stand-in still means "not mapped".
- **Cricket on phones.** The shot buttons were below the screen on a phone,
  a finger on the pitch could not scroll down to them, and starting needed
  a tap "on the ground". Games now have a one-line header on phones (the
  description is behind ⓘ); the pitch leaves room for DEFEND, STROKE and
  LOFT on any phone; and a start screen inside the pitch has the team, the
  difficulty, a big "Start batting" button and a three-line how-to. A first
  match starts on Easy; the last choices are kept on the device.

### Added
- **Directions for every suggested place.** Ask maNOWj's nearby answers
  list the places they name, each with Directions from where it searched
  (the chat closes so the route shows on a phone). The agents' answers and
  the agent team's report list the places they name from their evidence,
  with Directions. Each Make My Trip stop has Directions from the stop
  before it, by the plan's mode.
- **Cricket teams.** Bat for India, Australia, England, Pakistan, South
  Africa, New Zealand, Sri Lanka, West Indies, Bangladesh or Afghanistan,
  in that side's colours, against another side in theirs; the scoreboard
  shows your team. Names and colours only, no badges. The stadium boards
  now say maNOWj instead of the old GEOINTEL name.

## v3.7.22

Asked for 17 December 2026: "it should not fail any feature in future … re
check and fix all". Every feature was checked live first: all 21 checks
passed, with Overpass still down and its features answered from the
map-tile backup.

### Fixed
- The landing page's map (/ai-map-search) showed no satellite photos, only
  the sea colour behind the tour. Its tiles use the deepest:// loader
  (v3.7.x, sharper satellite photos), which only the main map registered,
  so the browser refused every tile ('URL scheme "deepest" is not
  supported'). Every map now registers the loaders it needs
  (src/features/map/mapProtocols.ts), and a test fails if a new map forgets.
- "Show countdown" in the admin dashboard now works. The maintenance page
  counts down to the estimated completion when it is a length of time
  ("About 30 minutes") or a clock time ("10:30 PM", read as India time
  unless it says UTC). Other text shows as before.

### Added
- The street and terrain maps switch to Esri's matching maps when their own
  provider (OpenStreetMap, OpenTopoMap) fails or doesn't answer within 8
  seconds. A provider that fails 3 times in a row is skipped for 2 minutes,
  so the map doesn't wait on a dead server. Before, either one being down
  or blocking the site left a grey map.
- The six-hourly live check now also covers:
  - one picture from each map provider that visitors' browsers load
    directly (street, terrain, satellite, dark and the two backups);
  - the rain radar and one of its pictures;
  - the earthquakes layer.

  A provider being down is a warning, not a failure, as for every outside
  service.

### Future-proofing
- The site now runs on Node.js 24 on Vercel (`"engines"` in package.json),
  and the checks on GitHub test on Node.js 24. Before, the version was
  whatever the Vercel project settings said. Vercel switched Node.js 20 off
  on 1 October 2026, and 22 is next. Node.js 24 is supported until April
  2028. One tile-loader line needed a change to run on it.
- The whole test suite also passes with the clock set to 23 December 2026,
  1 June 2027, 1 January 2028 and 15 July 2031, so no test or feature
  breaks on a date.

### Checked, nothing to change
- npm reports a security problem in MapLibre 4 (GHSA-jrc7-96c5-q579). It
  can only be used through a map credit written by someone else, and every
  credit on this site is the app's own text. Moving to MapLibre 5 or 6 is a
  bigger change, left for later.

## v3.7.21

Asked for 16 December 2026.

### Removed
- One more person's answer, from those added for the office week.

## v3.7.20

Asked for 16 December 2026.

### Removed
- One person's answer, and every mention of a girlfriend, from Ask
  maNOWj. Questions about a girlfriend go to the AI, which keeps Manoj's
  private life private. The best-friends answer was updated to match.

## v3.7.19

Asked for 15 December 2026, for one week while Manoj's office tries Ask
maNOWj. He confirmed the people named are fine with their lines being
public. (These answers were removed on 28 December 2026, in v3.7.45, and
the names were taken out of these notes then.)

### Added
- Ask maNOWj answers about more people in Manoj's life, in his words, with
  a little extra warmth and fun: friends, the person who inspires him, his
  ten leads at the office, a colleague, and a story about the office door.
  Each lead has a supportive line of their own. No AI model is used, so
  the answers are instant.
  - Questions about groups: his best friends, his leads, and who broke
    the office door.

  Each name matches its usual spellings and its Telugu and Hindi script,
  with "who is", "tell me about", "evaru" or "kaun hai". People with the
  same first name are told apart, and a film star with the same name is
  not confused with them.
- "Who is" with any other name gets one of 25 funny answers ("Hi Jyothi!
  I think you'll be the next prime minister…"). A name typed on its own,
  which is not a place, is asked the same way. Questions about famous
  people and roles ("who is the mayor of Hyderabad") still go to the AI.

### Ends by itself
- All of today's additions stop answering after 22 December 2026
  (midnight in India), with no deploy needed. Sreeja and Seema stay.

### Fixed
- A name typed on its own ("Jyothi") no longer moves the map to a place
  that only starts with it ("Jyothi Nagar"). One word now has to match a
  place's name exactly.

## v3.7.18

Asked for 14 December 2026: "if the person ask near by places … it need to
show and chat bot also if i ask about any thing by using adress or
coordinates or with any type it need to provide answer".

### Added
- Ask maNOWj reads the place in a question. It understands:
  - a place name: "hospitals near Charminar", "is Gachibowli safe?",
    "where is Golconda Fort", or just "Golconda Fort";
  - an address ("Plot 12, Road No 3, Banjara Hills") or a PIN code;
  - coordinates written any common way: "17.385, 78.4867", "17.385 N,
    78.4867 E", degrees-minutes-seconds, "lat … lon …", and Google Maps,
    OpenStreetMap and geo: links;
  - a Plus Code ("CF7Q+2V Hyderabad");
  - "near me", "my location" and "where am I";
  - Telugu and Hindi word order: "Ameerpet lo restaurants", "Charminar
    daggara hospitals", "Banjara Hills ke paas ATM", "mere paas ATM".

  The map moves there, the same way as picking the place in the search box.
  The AI then answers about that place, using the facts fetched for it.
- Nearby questions are answered on the map. "Hospitals near Charminar",
  "nearest metro station", "what's near me", "schools in this area" and
  "what is within 1 km" mark the places on the map. The chat says how many
  there are and names the three closest, with their distances. The answer
  has "Show on map" and "Full list" buttons. A short follow-up such as "and
  schools?" runs the same search for schools around the same place.

  No AI writes these answers. They work even when the free AI is busy, and
  the count is the map's own.
- A short Google Maps link (maps.app.goo.gl) gets an explanation of how to
  share the place instead. These links don't include where they point.
- With no place picked, Ask maNOWj offers "What's near me?". It also says
  you can name a place in your question.
- A question that names somewhere the map search can't find gets a plain
  answer saying so. The app doesn't search around a different place.

### Fixed
- The Analyse panel's counts use the full count. "Places inside" and
  "Found" no longer stop at 60 in a busy area, and the note says when the
  map shows only the 60 closest.
- Nearby counts a place where the map draws it, at its middle. A hospital
  campus whose grounds reached into the circle but whose middle was outside
  it was counted, but no dot was drawn for it.
- The conversation sent with a follow-up question is now only the part
  about the current place. Before, a second question at a place sent the
  whole thread, including turns about other places.

### Checked live after v3.7.17
- Nearby counts the full number: 18 hospitals and clinics within 1 km of
  Koti (checked 14 December 2026; answered from the map-tile backup).
- Not checked live: the people answers. Questions to Ask
  maNOWj are POST requests. The only way to send one to the live site from
  here is the browser on Manoj's computer, and it was offline.

## v3.7.17

Reported 14 December 2026: Ask maNOWj "not working properly".

### Added
- Ask maNOWj answers who Sreeja and Seema are, in Manoj's own words,
  after he confirmed they are fine with anyone on the site reading them. They are built-in answers, so they come instantly, with no AI model.
  They match the usual spellings, "who is", "tell me about", Telugu "evaru"
  and Hindi "kaun hai", and the names in Telugu and Hindi script. Every
  other personal question is still declined.

### Fixed
- Place counts. Asked about Koti in Hyderabad, Ask maNOWj said 13
  hospitals within 1 km, then 6 a minute later; there are 18. It counted
  the list of the 60 closest places of every kind, so how many hospitals
  made the list depended on how many shops were closer. Nearby now returns
  the full count of each kind and the closest place of each, and the AI
  agents, Ask maNOWj, the city pages and the compare page use them. City
  pages could never show more than 60 of anything within 5 km before.
- The built-in answer about data sources now mentions the map-tile backup.

### Checked live after v3.7.16
- The live check after the merge: 21 passed, 0 warnings. Area evidence,
  Property type, Site and construction, Nearby places and 3D buildings were
  all answered from the map-tile backup, in 65 to 490 ms.

## v3.7.16

Overpass, OpenStreetMap's free live data server, was still down on 14
December 2026: the live check had shown four features failing for days
(Nearby places, Area evidence, Site and construction, 3D buildings). The
owner chose the free fix: the same map-tile backup that brought Property
Intelligence back in v3.7.15.

### Fixed
- Nearby places, Area evidence, Site and construction, and 3D buildings now
  read OpenFreeMap's map tiles when Overpass fails, is slower than 3
  seconds, or has failed on the server in the last ten minutes. The AI
  agents use the same answers, inside their 8 seconds per source.
- Every answer read from the tiles says so: the source line, a note in the
  panel with the date the tiles were built, and what the tiles cannot show.
  The site panel counts "roads being built", not "under construction", and
  says building sites, construction areas, greenfield land, railways being
  built and planned roads could not be checked, instead of showing none.
- Records read from the tiles have no OpenStreetMap id, so their links open
  the map at the spot instead of an entry that does not exist.
- The property lookup's tile reader no longer calls unknown places shops: a
  Hindu temple next to a building read as "a hindu shop". Places of
  worship, pitches, metro stations and subway entrances are read correctly.
- Reading a wide circle (a 1.5 km Nearby search) used to take only the
  tiles under its four corners; it now reads every tile it covers, up to 36
  (the 5 km search in Hyderabad), and reports a smaller radius where 36 do
  not reach.
- The status page lists OpenFreeMap's map tiles, with the date they were
  built, and the live check says when a pass came from a backup.

### Correction
- v3.7.15 said the tiles merge buildings into blocks. They group buildings
  of the same height into one tile feature, but each keeps its own outline,
  which is what the 3D buildings backup draws.

### What the tiles cannot do
- No building types, so residential and industrial counts come from land
  use alone and can be low; not every kind of shop; no names on buildings.
- Answers from the tiles are kept ten minutes, not six hours, so the full
  answer returns soon after Overpass does.

## v3.7.15

Reported 9 December 2026, after v3.7.14 went live: Property Intelligence
still said the building could not be checked at 17.390436, 78.454896 in
Hyderabad.

### Why v3.7.14 was not enough
- Nominatim, the first backup, only knows buildings with a name or an
  address. At that point it answered with Darus Salm Road, 45 m away, which
  the backup rightly refused to call the building.
- The public Overpass servers are not coming back for this app.
  overpass-api.de now answers "You are permanently banned from
  overpass-api.de. Please install your own Overpass API or use a commercial
  service"; kumi.systems and private.coffee answer that their database file
  is missing; openstreetmap.fr and mail.ru did not answer (checked from the
  owner's own connection, 9 December).

### Fixed
- A second backup reads OpenFreeMap's map tiles (free, no key, no request
  limits, built from OpenStreetMap, about weekly): whether a building is
  drawn at the point, the land use there, and the named places and shops
  within 150 m. Nominatim and the tiles are asked together; Nominatim's
  building wins when it has one, because it has the building's own tags.
- Tiles merge buildings into blocks and keep neither a building's type nor
  its OpenStreetMap id, so nothing is made up: the building is "a building"
  with no size, nothing is read as inside it, and every line that would have
  named an OpenStreetMap object says "read from map tiles" instead.
- At the reported point the answer is now Residential, inferred, 20%,
  explained as a default because nothing mapped says what the building is
  used for, instead of an error.

### Verified
- New unit tests read tiles built in the test in OpenFreeMap's format, for
  the same tile as the reported point (mock content), and the route's choice
  between the backups. The real tile for that point was read on 9 December
  from the owner's own connection: it held a building outline at the point,
  no land use, and the places listed above.
- Type check, all unit tests, colour contrast, the build and the browser
  tests pass. Not yet tried from the live server.

## v3.7.14

Reported 9 December 2026: Property Intelligence was not working.

### Fixed
- What's here and the Property Intelligence agent work again while
  OpenStreetMap's Overpass servers are down. Since 7 December every public
  Overpass server had been refusing or timing out on this app's server, and
  the building at a point came only from Overpass.
  - The building is now read from Nominatim when Overpass fails, when it has
    not answered within 3 seconds, or straight away while Overpass is known
    to be failing. Nominatim runs on the same OpenStreetMap data and was
    answering.
  - Its answer goes through the same rules as an Overpass answer: whether
    the point is inside the building or next to it, its type, floors and
    height.
  - It is labelled as a backup that knows only the object mapped at the
    point, in the panel, in the classification's limitations and in the
    agent's evidence. No browser keeps it, and the server keeps it for 10
    minutes, as Nominatim's usage policy asks.
  - A last good Overpass reading of the same point still comes first.

### Still down while Overpass is
- Area evidence, Nearby, radius counts and 3D buildings. They need a
  dependable Overpass source (a paid address, the visitor's browser, or a
  private server), which is the owner's choice.

### Verified
- New unit tests: the conversion of Nominatim's answers (building, campus,
  shop, multipolygon, nothing usable) and the route's three backup paths
  (Overpass fails, Overpass is slow, Overpass known to be down), with
  Overpass and Nominatim answered by the tests (mock).
- Type check, all unit tests, colour contrast, the build and the browser
  tests pass. Not yet tried against the live Nominatim server.

## v3.7.13

Reported 7 December 2026, during a maintenance window: line gaps and bold
words could not be added to the maintenance message.

### Fixed
- The maintenance page shows the message the way it was typed. The admin
  box always kept the line breaks, but the page put the whole message in one
  paragraph, where the browser folds every line break into a space.
  - Enter starts a new line.
  - An empty line leaves a gap.
  - Two stars on each side make words bold: **back by 9 PM**. A B button
    next to the box does this for the selected words, and takes the stars
    away again.
- The admin preview shows the same lines, gaps and bold as the real page.
- The message is read as text, never as HTML, so a typed tag is shown as
  typed. API callers still get it as one plain line, without stars.

### Verified
- Unit tests for the rules, the B button and the plain-text version, and a
  real-browser check of the maintenance page on a phone and a desktop
  screen, with the maintenance setting answered by the test (mock).

## v3.7.12

Asked on 7 December 2026: when someone asks Google, ChatGPT or any other
assistant about maNOWj GeoIntel, the answer should cover everything, the
games and the water ripples included.

### Added
- An All features page (/features), in the sitemap and linked from every
  guide page: all 28 features in 8 groups, each of the 10 games in maNOWj
  PLAY with its tagline, the water ripples, the data sources, five questions
  and answers (marked up for search) and what the app cannot do.
- src/seo/productFeatures.ts: the one list behind every description of the
  app, and a test that keeps the others in step with it.

### Changed
- Home page structured data: 28 features (was 11, with no AI agents, games or
  ripples), a full description, and the names people type ("Manowj Geo
  Intel", "Manowj GeoIntel").
- The line Google shows under the home page now names the AI agents, live
  navigation, 10 games and the water ripples (154 characters; the five
  search phrases are kept).
- The home page's built-in text, llms.txt, the landing page's cards and the
  README describe the whole app from the same list.
- maNOWj Daily, removed on request with the other map games, was still
  advertised on the home page, in llms.txt and on the landing page; no
  longer.
- Visitor-facing names everywhere: "Ask maNOWj" is the chat assistant and
  "Find things on the map" the plain-English map search ("Copilot" is a code
  name only).

### Verified, and not
- Unit tests (2,002), type check, build (156 pages), colour contrast and the
  20 end-to-end runs pass.
- What Google, ChatGPT and other assistants say is up to them. They describe
  the site from these pages once they read them again, which happens on
  their own schedule; asking Google Search Console and Bing Webmaster Tools
  to re-read the home page and /features after the merge speeds that up.

## v3.7.11

Asked on 6 December 2026: "some people are not clicking Allow, so they do
not show in Google Analytics; how do I get real data?"

### Added
- An anonymous visit count for everyone, with Vercel Web Analytics (the
  counting built into the site's host): no cookies, nothing stored on the
  device, and Vercel says the data is not tied to an IP address. It keeps
  the page, the site the visitor came from, country, region and city, and
  device type, operating system and browser. Only the page name is sent,
  never a shared link's coordinates; the admin page is not counted. The
  Hobby plan includes 50,000 page views a month; past that, Vercel pauses
  counting until the next month.
- The six-hour live check warns when the counting is switched off in
  Vercel (a WARN, not a failure).

### Changed
- The consent banner used to ask "Can we count this visit?". It now says
  first that visits are counted anonymously, with no cookies, and asks
  only whether to also use Google Analytics and error reports. Google's
  tag still loads only after Allow.
- Not counted, on purpose: anyone who said no to the old question (their
  answer refused exactly this, so it stands, and they are not asked
  again), browsers that send Do Not Track or Global Privacy Control, and
  people whose blockers stop the script (it is not disguised to get past
  them).
- The privacy page describes the count and who it skips.

### Owner's step
- Vercel, project manowj-geointel, Analytics, Enable. Vercel serves the
  counting script from the next deployment after that, so enable it
  before merging, or redeploy after enabling.

### Verified, and not
- Unit tests, type check, build, colour contrast and end-to-end tests
  pass, including new ones: a first-time visitor is counted and a shared
  link's coordinates are cut off; someone who refused under the old
  banner, and a browser sending Global Privacy Control, are not counted
  (both shown to fail when the rule is removed). Vercel's script exists
  only on Vercel, so the end-to-end tests use a stand-in for it (MOCK);
  what Vercel records was not checked.

## v3.7.10

Asked on 6 December 2026, after v3.7.9 went live: "is anything missing?"
for the four months the site is meant to run without changes.

### Fixed
- Rain radar: RainViewer cut back its free service on 1 January 2026 and
  now serves radar tiles to zoom 7 only, but the map asked for them up to
  zoom 10, so zooms 8 to 10 (city level) were asking for tiles that no
  longer exist. The map now fetches to zoom 7 and stretches that image
  beyond it (about 1.2 km a pixel, the radar's own grid, so nothing real is
  lost), and the "past the radar's real detail" note starts at the same
  zoom. Only observed frames are used: RainViewer's forecast frames were
  discontinued the same day, and the newest-frame rule always picked one.
- Alerts: the check that runs right after each deploy belongs to Vercel's
  robot account, so GitHub's "run failed" email for it went to nobody. A
  failed check (after a deploy or on the six-hour schedule) now opens one
  issue, "Live site check failing", which GitHub emails to the owner, and
  the next passing run closes it.
- The six-hour check no longer stops after 60 quiet days: once the code
  has been unchanged for 45 days, each scheduled run switches the workflow
  on again through GitHub's API, which restarts GitHub's 60-day count.
- GitHub Actions: checkout and setup-node v4 ran on Node 20, which GitHub
  has retired and was forcing onto Node 24 with a warning on every run;
  both are now v6, built for Node 24.

### Checked, and left alone
- npm audit reports one critical advisory in maplibre-gl 4.7.1
  (GHSA-jrc7-96c5-q579): its HTML clean-up for map credit lines can be
  fooled by a crafted credit line. It needs a credit line written by
  someone else (a third-party style or a user-supplied one). Every credit
  line in this app is fixed text in the code (OpenStreetMap, Esri, NASA
  GIBS, RainViewer), and nothing puts outside HTML into the map, so it
  cannot be triggered here. The fix is only in maplibre-gl 5.24.1 and
  later, a major upgrade of the map engine that is better done after the
  four months than right before them.
- Node.js on Vercel: Node 20 was switched off on 1 October 2026; this
  project already builds on a newer version (the 5 December deploy built),
  and Node 22 is supported to April 2027.
- The database (Supabase) stays awake: the status check reads it every
  six hours, and the API reads its maintenance setting for visitors.

### Verified, and not
- Unit tests, type check, build, end-to-end tests and the colour-contrast
  check pass. The radar change is tested against RainViewer's documented
  limits, not against the live service. The workflow scripts were run
  against a stand-in for GitHub's command-line tool (MOCK): opening one
  issue, not opening a second, closing it, and switching the schedule on
  only after 45 quiet days. They run for real on GitHub after the merge.
  That switching the workflow on restarts the 60-day count is GitHub's
  behaviour as reported by widely used keep-alive tools; GitHub does not
  document it, so it is confirmed only when the 60 days pass.

## v3.7.9

Asked for on 6 December 2026: the search area took too much of the map,
people kept asking how to use it and could not find features, real-time
navigation misbehaved, and the site has to run for four months without
changes.

### Changed
- The map's top bar is one row: Directions, What's here, Site plans,
  Nearby, Measure, Report, Guide. The search area is 94 px tall on a
  computer, down from about 170. Nearby opens the near-you searches (Fuel,
  ATM, Hospital, Food, Metro & bus, Pharmacy, Café, Everything nearby) just
  under it; Guide says in one line what each tool does and links to the
  full guide. The location button is icon-only (still named for screen
  readers). Nothing was removed.

### Fixed
- Navigation: a gap in the GPS (15 seconds without a fix) no longer ends
  the trip; one GPS watch lasts the whole trip instead of restarting at
  every stage; a reroute keeps the old route until the new one arrives and
  goes back to it if the new one fails; the screen stays on while
  navigating; the map turns with the road only above about 7 km/h, and
  smoothly.
- Directions: routers are asked 4 seconds apart within 15 seconds, so a
  hung router no longer runs past the app's 20-second wait. When the
  walking or cycling router is down, a road route from the driving router
  is offered, timed at walking or cycling speed, with a note saying so.
- AI: after the pinned Gemini models come Google's "-latest" aliases, so a
  retired model does not stop the answers; a model refusing a temperature
  is asked again without one; a model with no free allowance moves to the
  next instead of pausing Gemini. Agents show their last written answer
  (up to 6 hours old, with its time) when every AI provider is down.
- Property type, the area report and population serve their last good
  answer (3 hours, 24 hours and 7 days old at most), marked stale, when
  every source is down, as happened on 3 December.

### Verified, and not
- Unit tests (1,976), type check, build, end-to-end tests (14, phone and
  desktop) and the colour-contrast check pass. Provider, GPS and router
  behaviour is tested with fakes (MOCK); none of it was checked against
  the live services, and live navigation was not driven on a real phone.

## v3.7.8

### Fixed
- Waves glitched at land borders (3 December 2026): they bounced off the
  coast with bright jagged lines, and off lines drawn on the sea (sea
  borders, ferry routes, label halos) as if those were walls, which on the
  satellite map left hard white blocks in open sea. Now:
  - the waves read water loosely (any bluish colour the map draws on water,
    half of a 7 x 7 patch), so lines and labels on the sea are not walls
    and a straight coast stays where it is drawn;
  - the last 8 cells (24 px) before land act like a beach: the waves are
    soaked up gradually and their light fades out, so no line is drawn
    round the coast. On a test basin the water by the shore moved about a
    tenth as much as against a plain wall;
  - gentler light (glints at most 55% white instead of 85%), shorter wakes,
    and a jump of more than 90 px starts a new wake instead of cutting a
    straight line through the water;
  - at most 5,000 new cells are looked up per frame, so a fast sweep cannot
    stall a frame.
  Checked in headless Chrome with drawn test tiles (coast, sea label, sea
  border; Standard and Satellite): before, the waves bounced off the border
  line and left jagged white blocks; after, they cross it and fade at the
  shore. Not yet checked on the live site with real tiles.

## v3.7.7

### Fixed
- Population answered too late for the app. The live check measured 24 and
  28 seconds for Hyderabad, past the 20 seconds the app waits for any
  answer, so the Population panel gave up first. The sources are now asked
  side by side after 3 seconds instead of one after another, and the
  answer always comes by 15 seconds: Wikidata's detailed figure (with
  density) when it is ready, else its simple figure, else OpenStreetMap's.

### Changed
- Privacy page: it now says that feedback and job applications store the
  sender's IP address and browser, and, under "not yet true", that these
  are not erased automatically yet.
- Admin dashboard: warns the signed-in owner when the server's admin key
  is shorter than 20 characters. Short keys still work.

### Added
- supabase/migrations/0007_erase_old_ip_addresses.sql: erases the IP
  address and browser of submissions older than 30 days, keeping the
  message, every day (pg_cron). Not run automatically: it deletes data in
  the live database, so the owner runs it. Tested on a local PostgreSQL 16.

## v3.7.6

Asked for on 30 November 2026, before a review by the Apple Maps spec team:
"property type must be accurate", a real-time web search in Site plans,
and more realistic waves.

### Changed
- Property type reads what is actually at the point where it used to fall
  to the Residential default:
  - a road or railway (the point within its mapped or usual width of the
    centre line) is Transport, naming the road; a tap in the middle of a
    street is the street, not the house beside it;
  - natural land (woods, scrub, sand, desert, beach, rock, scree, glacier,
    wetland) is Open Space, by name;
  - open country with nothing built mapped or drawn for about 100 m is
    Open Space ("open, undeveloped land"), not Residential. Both the map
    data and the drawn map tile must agree;
  - car parks, stadiums, power stations, substations, works, quarries,
    landfill, vacant land, piers, runways, multi-storey car parks, barns,
    greenhouses and other farm buildings are read for what they are;
  - water inside a hotel's, school's or hospital's grounds is that
    property's pool or pond, not the sea.
  The Residential default stays for built-up land with nothing mapped on it.
- Waves are now a simulated water surface: the cursor leaves a wake, rings
  spread, cross, reflect off the shore and fade in about two seconds, lit
  like sunlight on water. Cleared when the map moves; off for reduced
  motion and on touch screens.

### Added
- Site plans: "Live web search: building and approvals in the news". A
  Google News search, run when the panel opens, for building permissions,
  RERA and planning approvals, construction and public works at the place,
  in the country's own edition and language. Each headline opens the
  publisher; the block says a news report is not an official record.

### Verified, and not
- Unit tests (1,942), type check, build, end-to-end tests (12) and the
  colour-contrast check pass. Tests that stub the news feed, the map or the
  canvas are labelled MOCK.
- The waves were checked on screen in headless Chrome with simulated water
  tiles: a sweep leaves a wake and rings that fade; 31 frames in 500 ms
  while running, worst frame 16.8 ms.
- Checked against live data on 30 November 2026, from a browser in India:
  - the new map-data query runs on a public Overpass server (HTTP 200,
    valid answer, no warning) at Wave Rock, HITEC City, the Libyan desert
    and the Amazon;
  - a point on HITEC City–Madhapur Road, read by this code from the real
    answer, is Transport 70%, "a secondary road", naming the road;
  - the desert and the rainforest: the map server has nothing there, and
    the real map tiles show no building or street (all desert colour; all
    forest colour), so both read Open Space 45%, where they used to read
    Residential 10%. The tiles at Wave Rock and HITEC City read built up;
  - Google News, searched with the exact words this code uses, gave 65
    stories for Hyderabad approvals (RERA approvals, master plan news) and
    36 Spanish-language stories for Tepatitlán (a new railway station,
    housing land).
- Not checked: this branch's own server end to end. The Vercel test copy
  asks for a Vercel sign-in, so the checks above ran the same query and
  code outside it.

## v3.7.5

Asked for on 30 November 2026, after v3.7.4 went live: property types on
land everywhere again (buildings are not drawn in many towns), none on
water, and waves under the cursor over the sea.

### Changed
- Property type is given everywhere on land again. The buildings-only rule
  from v3.7.4 is removed: in Tepatitlán, Mexico, the satellite photo shows
  a dense town but no building outlines are drawn, so it gave nothing.
- Where no building outline is drawn, a business or place mapped at the
  point (within 15 m) now decides the type, before the land use and the
  Residential default. A search for a bar there now reads Commercial.
- On water (the sea, a lake, a river) there is still no property type,
  now read from the map itself rather than from the absence of a building.
  The AI agents and the report say the same.

### Added
- Waves under the cursor: moving the mouse over water sends small ripples
  out from it. Off for reduced motion and on touch screens.

### Verified, and not
- In a browser on 30 November 2026: OpenStreetMap's tiles of the open
  Arabian Sea and of Hussain Sagar are #aad3df in every pixel, land tiles
  have none; the tiles load with CORS from manowj.com. The server's PNG
  reader decodes the real sea tiles to the same colours the browser saw.
- In the built app with simulated tiles: the bar reads Commercial 60%; a
  sweep of the mouse over water left a trail of ten ripples.
- Not verified: the deployed site.

## v3.7.4

Reported 30 November 2026 with two screenshots: a point in the Arabian Sea
was called RESIDENTIAL; a search for "Mexico" opened at street level in a
field with grey "Map data not yet available" squares over the satellite
map; and site plans did not seem to work there.

### Changed
- A property type is given only for a building. With no building at or
  next to the point (the sea, a field, a road, the centre of a searched
  country) the panel says so and asks for a tap on a building; the report
  and the AI agents say the same. The Residential default still applies to
  a building whose use nobody has mapped. If the building lookup fails,
  no type is shown until it is tried again.
- Searching a country, state or city shows it whole instead of keeping the
  last zoom at its centre point.
- Site plans: the official sources come first and appear at once, then
  the satellite photo, then the mapped construction. Where nothing at all
  is mapped (open water, unmapped land) the wider construction search waits
  to be asked for, instead of about 26 seconds of automatic spinners.
- Official sources added for Mexico, Brazil, British Columbia, Flanders
  and Austria, each page opened first. Mexico City's land use map was left
  out because it did not load.

### Fixed
- Deep zoom on the satellite map: where Esri has no photo at the deepest
  level it used to send a grey placeholder card. Tiles are now asked for
  with blankTile=false and drawn through a small loader that, when a tile
  is refused, scales up the sharpest real photo above it. The same loader
  fills the gaps in older Time travel photos.

### Verified, and not
- From a browser in India: Esri's z18 tile at the centre of Mexico is a
  real photo, z19 a placeholder, and z19 with blankTile=false is refused
  without CORS headers. MapLibre 4.7.1 fills a refused tile from the level
  above only when the refusal carries CORS headers (100% vs 0% of the map
  in a local test), which is why the loader is needed. The built app with
  Esri simulated that way showed the photo over 84% of the map canvas
  (the rest is the app's own buttons), against 98% grey placeholder for
  the version before this change.
- Not verified: the deployed site. Check after the next deploy.

## v3.7.3

Reported 30 November 2026: tapping through Site plans led to the
OpenStreetMap website, which showed nothing about the plot. The owner
asked for real-time, accurate information, valid sources, and for it to
work at any location in the world, because map-data teams will test it
at real places.

### Changed
- Construction records open their details inside the app, with the
  official places to check them. The OpenStreetMap entry is kept only as
  a small, labelled link.
- OpenStreetMap is no longer offered as a site plan link. Google Street
  View, Apple Maps and Apple Look Around were added, built from each
  provider's documented link format.
- Telangana: TG-RERA opens its public project search; IGRS (EC and
  market value) added; HMDA's zone maps re-checked.

### Added
- Latest satellite photo of any spot on Earth: date, satellite and cloud
  from the European Space Agency's Sentinel-2 catalogue, each opening
  that exact photo at that spot; plus the app's own sharp archive to
  compare past years. New endpoint /api/satellite.
- Official land records, planning and permit portals for 19 countries
  outside India, every page opened on 30 November 2026. Elsewhere the
  panel says no portal has been checked rather than guessing; in open
  water it says no country could be identified.
- Smoke test checks for the satellite photo on land (under 30 days old)
  and in the open ocean (none).

### Verified, and not
- Verified against the real catalogue: Hyderabad (28 Nov, 18.44% cloud),
  London (with and without the cloud filter) and the open Pacific.
- Not verified: the deployed route itself (the workspace cannot reach
  the live site). The smoke test checks it after the next deploy.

## v3.7.2

### Fixed
- 29 November 2026, about 15:15 to 15:35 India time: every API route
  answered HTTP 500 after v3.7.1 deployed. A file the server shares with
  the app gained an import through the "@/" path alias, which the app and
  the tests resolve and Vercel's functions do not; every route loads
  through one entry, so the whole API failed to start. Fixed by a relative
  import (PR #25).

### Guards, so it does not happen again
- tests/unit/serverImports.test.ts walks everything the API loads at run
  time and fails on any import the server cannot resolve. It fails on the
  broken version and passes on the fix.
- scripts/smoke.mjs asks the live site one question per feature (search,
  address, weather, area evidence, property, site and construction,
  nearby, 3D buildings, population, officials, news, directions, air
  quality, imagery dates, one AI answer). FAIL means our deployment is
  broken; WARN means an outside service is down. `npm run smoke --
  https://www.manowj.com`.
- .github/workflows/smoke.yml runs it after every production deploy and
  every six hours; a failure makes GitHub email the owner.

## v3.7.1 (unreleased, branch ai-property-fixes)

Reported 28 November 2026 from a client meeting the day before: Ask
maNOWj did not answer, the AI agents were slow and then said the servers
were busy, and property type still came back with nothing when no source
described a building.

### Fixed
- AI answers no longer depend on OpenRouter's shared free models alone.
  Groq (GROQ_API_KEY) and Google Gemini (GEMINI_API_KEY) are asked first
  when their keys are set: answers in seconds, each with its own free
  allowance. OpenRouter stays as the last resort. Good agent answers are
  kept for 15 minutes per agent and place, so reopening a place is
  instant.
- No visitor is told "the free AI is busy, try again later" any more.
  When no written answer is possible, the agents, the team report and the
  chat show the checked facts with one neutral line; the reason is kept
  for diagnostics and the server log.
- Ask maNOWj no longer gives up when the AI cannot read a question: it
  tries a looser reading of the same words ("show me hospitals" finds
  hospitals), and a question that means nothing gets an example of how to
  ask.
- Property type reads only the building and the land it stands on, never
  the neighbourhood, which gave wrong answers for exactly the buildings
  people tap (a house in a shopping street read as Commercial). New
  research about the building itself: businesses mapped just outside its
  wall (within 8 m, no other building nearer, the usual way ground-floor
  shops are drawn) count as its own, 65%; one or two shops below two or
  more floors read as homes above shops, Mixed Use. When nothing describes
  the building it is Residential, labelled as a default: 30% for a
  house-sized footprint, lower for bigger ones. The same when the building
  could not be checked, with Try again.
- A tap on a building opens the Overview with the property type first and
  everything else folded under "More about this place".
- A building with no height or floors mapped is one floor, 3.2 m, said to
  be assumed (it showed "Not mapped", and the 3D view drew it at 7 m). A
  building mapped with a type keeps its type's usual height (an apartment
  block 15 m), said to be an estimate. One set of rules
  (src/lib/buildingHeight.ts) for the 3D view, the panel and the agents.

### Faster
- The map page downloads the map code together with the app instead of
  after it (preload tags written at build time; city pages get only the
  map library, other pages neither), and opens the connection to the tile
  server early.
- Sentry is not downloaded at all when no reporting address is set (it
  was about 160 KB compressed, fetched for nothing).
- Folded panels fetch nothing until unfolded: the officials panel always,
  and everything under More about this place after a building tap.

### Needs
- GROQ_API_KEY in Vercel (free at console.groq.com/keys) for the speed-up.
  Without it the AI behaves as before, with the new wording.

## v3.6.2 (unreleased, branch property-reliability)

Reported 26 November 2026, evening: a building beside NH163 still read
Unknown, and a tap on the ground nearby "sometimes works" while a tap on
the building does not.

### Fixed
- Shops, offices and clinics mapped inside a building were never found on
  the live site: the lookup asked for them without their positions, so
  none could be placed inside anything. "Commercial, from the businesses
  inside it" now works.
- An answer the map server cut short is now said to be one, with Try
  again, and no browser keeps it. It used to be kept for an hour, so a
  building read from a partial answer stayed wrong however often it was
  tapped.
- The land search is lighter (300 m and 150 m, from 500 m and 200 m), and
  large unnamed land-use zones are also found through the area index on
  servers that support it.

### Changed
- A tap on a building that says nothing about itself now gives the same
  neighbourhood reading a tap beside it gives, as a guess held at 35% at
  most (40% for open ground), and lists the nearest mapped places with
  their distances.

## v3.6.1 (unreleased, branch property-land-use)

Reported with screenshots on 26 November 2026: in Abids (Hyderabad) two
buildings read "Unknown ... no land use around it", and a tap near
Malakpet read "Nothing is mapped at this exact point".

### Fixed
- Property type now finds the land a building stands on even when that
  land has no name, which is most land. Both Abids buildings are inside an
  unnamed residential zone and now read Residential (inferred, 50%, because
  the zone covers a whole neighbourhood); the Malakpet tap is inside
  farmland and now reads Agricultural.

### New
- Parks, gardens, playgrounds and sports grounds read as Open Space, and
  farmland and orchards as Agricultural, instead of Unknown.
- When the map does not say what a building is used for, the panel links
  straight to editing it on OpenStreetMap, and to street photos of the
  spot on Mapillary to check by eye.

## v3.6 (unreleased, branch property-directions-seo)

Reported: Directions did nothing from a list of found places; an office
tower was called "RESIDENTIAL, VERIFIED, 95%"; some buildings were not 3D.
Also the SEO brief of 26 November 2026 (details in
docs/audit/SEO_AUDIT_2026-11.md).

### Fixed
- Tapping a place in an Analyse result (for example "ATMs within 2 km")
  opens Directions to it, starting where the distances were measured from.
  Unnamed places read as what they are ("ATM", or "State Bank of India
  ATM") instead of a code like "atms". Directions from "My Location" now
  starts there.
- Property type reads the building the exact point is inside, anywhere in
  the world: its own OpenStreetMap tags first, then the businesses mapped
  inside it, then the land or campus it stands on. Only the first two are
  ever called Verified. A house next door no longer decides it. Homes with
  shops or offices inside are Mixed Use; with no evidence it says Unknown.
- 3D buildings: buildings mapped as several parts (courtyards, large
  complexes) are now drawn; the whole view is filled (up to 16 blocks of
  about 1 km, nearest first) instead of a fixed 3 x 3 block around the
  centre; and up to 2,500 buildings are drawn per block (was 1,500).
  Clicking a 3D building selects that building, not the ground behind it.

### New
- The property panel shows the building's height (as mapped, or floors x
  3.2 m, saying which), floors, footprint and address, with links to check
  the building and the land on OpenStreetMap.
- City pages show the ground height near the centre (Copernicus 90 m
  elevation model, via Open-Meteo) and a "Tools to use in <city>" section.
- Visible questions and answers on the tool pages and the area report.
- Links written as ?lat=&lng=&layer= open too.

### Changed
- New titles, descriptions and headings for the homepage, the tool pages
  and the AI map search page, written around what people search for.
- The "needs JavaScript" notice can no longer be quoted under a search
  result.
- Structured data: the homepage is a SoftwareApplication (Utilities, Web);
  tool pages carry HowTo and FAQPage built from what they show; the AI map
  search page's questions are in its static HTML.
- The satellite history page describes the sharp past versions since 2014,
  not only NASA's 250 m imagery.
- City titles and descriptions fit what a search result shows.
- llms.txt lists every page.

## v3.5.1 (unreleased, branch ai-busy-fallback)

Reported: "What can this app do?", the first suggestion in Ask maNOWj,
answered "The free AI models are busy (rate limited) right now."

### Fixed
- Questions about the app itself are answered at once without the AI: the
  four suggestions shown before a place is picked, "what can you do",
  "hi", "thanks", and who built maNOWj. They no longer fail when the free AI
  is busy, and no longer use up its daily allowance.
- When the AI cannot write, the agent cards, Ask the agents together and
  Ask maNOWj (for questions about the place) still show the facts they
  checked, opened, with a plain note saying why there is no written answer.
  The route to the nearest place still works.
- A per-minute limit on the free AI used to be mistaken for one busy model,
  so each question went on to ask three more models that refused for the
  same reason, using up the day's allowance faster. It now stops at once,
  pauses briefly, and says what happened.

### Changed
- Clearer messages: "too many questions in the last minute", "today's free
  AI allowance is used up, it resets at midnight UTC (5:30 AM India time)",
  or "the free AI models are busy right now".
- Results written without a model now read "No AI model used: ..." instead
  of "Written by none: ...".
- Ask maNOWj names the real menu item, "Join Our Team".

## v3.5 (unreleased, branch agents-v2)

The AI agents now check their facts. Details in docs/agents/.

### New
- Ask the agents together: one request ("Is this good for a family home?
  Route to the nearest hospital") runs several agents, shows what they
  understood, the steps they really took with their times, a section per
  agent with its confidence, and a button that draws the found route.
- Make My Trip builds a 1-3 day plan from real mapped places near you, with
  every hop measured by the routing service. Reorder or remove stops,
  re-measure, and show the plan on the map.
- Every agent and Copilot answer comes with its evidence: each fact with its
  source and time, marked verified data, computed or unavailable. Tap a
  citation to see the fact behind a sentence.
- Navigation lists the routing service's alternative routes and first turns.

### Changed
- The agents and the Copilot no longer take facts from the page. The server
  fetches them, so nothing the browser sends can be stated as verified, and
  officials are looked up by the server only when you ask about them.
- Any sentence with a number that is not in the evidence is removed before
  you see it, and the answer says so.
- Confidence comes from which sources answered, not from the AI.
- With too little evidence, agents say "Insufficient verified data to provide
  a reliable conclusion." without asking the AI, which saves the daily quota.
- AI answers may take up to 40 seconds (was 35), since the evidence is
  fetched first.

### Security (branch deps-upgrade, on top of agents-v2)
- Vite 7.3.8, Vitest 4.1.12 and @vitejs/plugin-react 5 replace Vite 5 and
  Vitest 2, which had critical and high advisories in the dev server and the
  test runner. The site's browser support is unchanged (now written in
  vite.config.ts). Local development needs Node 20.19+ or 22.12+.

## v3.4 (unreleased)

Easier to find your way around, ready for visitors outside India, and a bug
hunt whose rule was: a failure is never shown as a fact. Details in
docs/audit/BUG_REPORT_2026-11-25.md.

### New
- The six AI agents are easy to find: a one-line "AI agents can explain this
  place" row at the top of every place, the bottom tab is now called "AI",
  and the agents come first in that panel.
- "All tools" in the header (it was a magnifying glass) opens one list of
  every feature. It keeps its label on phones.
- Visitors outside India get example places abroad, a map that opens on a
  city in their own time zone, and miles in the US and UK.
- Tracking counts a picked search result as an opened place, with the
  country of the place (never the address).

### Improved
- On phones, the bottom sheet drops out of the way while you pan or measure,
  the Fuel/ATM/Hospital chips step aside while a panel is open, and the
  measuring readout with Undo, Clear and Done sits above the sheet.
- Measurement handles are bigger on touch screens.
- The weather panel shows "as of" next to its source.
- Theme moved into Settings. The "quick game" pop-up no longer appears; the
  games are in More and in All tools.

### Fixed
- A brief Esri outage was cached for weeks as "no capture date published".
- An area outline that crossed itself showed a wrong, too-small area.
- Missing weather readings showed as 0°C or NaN, on screen and in the report.
- Overpass answers cut short were counted as complete; they are now flagged.
- Forecast days were labelled a day early in the Americas.
- Two dialogs were cut off behind phone browser bars, and safe-area insets
  had no effect.
- Population density could be computed from an area in the wrong unit
  (square metres or miles read as km²); areas are now converted from their
  Wikidata unit, and a Wikidata outage is reported as an outage.
- Fly maNOWj shows an angry Manoj when you crash and on the game-over card.
- The API refused nothing off the globe: `?lat=500` went on to the weather,
  Overpass, address and routing providers, and a blank `?lat=` meant 0,0.
  Every route now answers 400 first. Clicking a repeated copy of the world
  (beyond 180°) sent longitudes like 286; the map now sends -74.

### Security
- `source-map-js` updated to 1.2.4 (high-severity advisory, build tooling).
- The dev server listens only on this computer. Use `npm run dev:phone` to
  test from a phone on the same Wi-Fi.

## v3.3 (11 November 2026)

A clearer first screen, new guide pages, downloads, games, tracking and
search-engine fixes, following the v3.2 audit.

### New
- The first screen says what the app is for ("Check any address in
  seconds") and offers three localities to try in one tap.
- A Report button under the search box: the printable area report is now
  one tap away instead of three.
- Download results as CSV (Excel, Google Sheets) or GeoJSON (QGIS,
  ArcGIS) from the Nearby list and from analysis results.
- Seven guide pages, each linking into the app at a real place: the area
  report, radius search, measuring, satellite imagery by year, and pages
  for real estate, shops and restaurants, and planners.
- About now says who built the app, with links to his profiles.
- Fly maNOWj: tap to fly through the city towers and collect map pins.
  The sky turns from day to night as the score rises. Medals at 10, 20,
  30 and 50. Five second chances a day: continue from the same score
  after a crash, or restart.
- A small "Fancy a quick game?" card after about a minute of using the
  map, so visitors find out the games exist. At most once a day, three
  times in total, and never again once the games have been opened.
- Sound effects in every game (bat on ball, crowd, flaps, right and
  wrong answers), respecting the sound switch.
- Automatic checks on every pull request and push to main: type check,
  unit tests, colour contrast and build.

### Improved
- Less in the way: the "free to use" notice shows on the first visit
  only, "Join Our Team" moved into the More menu, the status badge
  appears only when something is wrong, and the duplicate 3D chip is
  gone. Coordinates are hidden on phones.
- The homepage title, description and search-result text now describe
  what the app does, and city, comparison and guide pages carry their own
  structured data in the HTML.
- Cricket rebuilt as a TV-style match: camera behind the bowler, a
  stadium with crowd and boards, bowler run-up, swing and spin, a speed
  gun, shot direction and DEFEND / STROKE / LOFT buttons or swipes, an
  aerial view of where the ball goes, a timing meter, umpire signals
  and DRS. Players are drawn as people, not blocks.
- Every page (city maps, comparisons, status, privacy, admin) has its
  own title, description and canonical address in the HTML, so search
  engines and link previews see the right page.
- Usage tracking now covers search, AI questions, area analysis,
  measuring, routes, layers, games, printed reports and feedback. Only
  for visitors who allow analytics; no search text, question or
  location is ever sent.
- Ask maNOWj answers questions about the founder professionally.

### Fixed
- On phones, the compass and fullscreen buttons were half hidden behind
  the search box and too small to tap. They now sit at the bottom right.
- On laptops with the side panel open, the search box covered the zoom
  buttons and the coordinates ran under the map credit.
- Addresses that do not exist now show a "page not found" page with a
  proper 404, instead of the map with a 200 that search engines saw as
  duplicate pages.
- Address search stays within the public geocoder's limit of one
  request per second, so heavy use cannot get the site blocked.

### Removed
- 60 Seconds, Flag Quiz and Impossible or Real.

## v3.2 (6 November 2026)

The first numbered release of maNOWj GeoIntel. It collects the redesign
work of November 2026.

### New
- Live location with a blue dot that follows you, a locate button, and
  near-me chips (petrol, ATM, hospital, food, metro, pharmacy, cafe).
- Mobile bottom sheet layout, built for one-handed use on phones.
- Feature tour that walks through the main tools, available from the
  More menu and the welcome notice.
- "Free to use" notice, including for Apple and Google employees.
- Admin console: overview with ratings and live system health,
  maintenance with a visitor preview and confirmation, feedback and team
  applications with search, filters and CSV export, and an activity log.
- Measurement points can be dragged to adjust a drawn distance or area.

### Improved
- New Aurora violet and teal colours, readable in light and dark mode.
- New logo; tapping the name goes home, tapping the icon opens the
  admin entrance.
- Ask maNOWj answers only what was asked, in a chat style, and falls
  back across several AI models when one is busy.
- Address search falls back to a second geocoder when the first finds
  nothing.
- Nearby search keeps working when map-data servers are slow.
- Link previews on WhatsApp, LinkedIn and X use a new image that stays
  readable as a small thumbnail.

### Fixed
- iPhone location failing indoors or timing out.
- Tour card running off the top of the screen.
- Cricket scoreboard text contrast.
