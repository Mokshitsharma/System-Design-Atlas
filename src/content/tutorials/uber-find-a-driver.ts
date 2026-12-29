import type { TutorialInput } from "@/lib/schema";

/*
 * Uber, feature deep dive: finding a driver and dispatching the ride. The reader is the rider
 * throughout. Everything not marked "public" is a proposed design, not a description of Uber's
 * internal systems.
 */

// Public: Uber says more than 40 million trips a day (Q4 2025). Everything else is illustrative.
const TRIPS_PER_DAY = 40_000_000;
const PEAK = 3;
const REQUESTS_PER_TRIP = 1.5;
const DRIVERS_ONLINE = 2_000_000;
const UPDATE_SEC = 4;
const CELL_CHANGE_SEC = 42;
const BYTES_PER_DRIVER = 64;

const avgTrips = TRIPS_PER_DAY / 86_400;
const peakTrips = avgTrips * PEAK;
const peakRequests = peakTrips * REQUESTS_PER_TRIP;
const locPerSec = DRIVERS_ONLINE / UPDATE_SEC;
const cellChanges = DRIVERS_ONLINE / CELL_CHANGE_SEC;
const indexMb = (DRIVERS_ONLINE * BYTES_PER_DRIVER) / 1_000_000;

const r = (n: number, d = 0) => Number(n.toFixed(d));

// Plain-English explanations, written with you as the rider.
const X = {
  you: {
    what: "You, standing on the pavement with the Uber app open.",
    why: "Everything in this tutorial happens between you pressing Request and seeing a driver's name.",
    input: "Your pickup point and the ride type you chose.",
    inside: "The app sends one ride request and then listens for updates: searching, driver found, driver arriving.",
    output: "A ride request, and later your driver's details on screen.",
    risks: ["Your pickup pin is slightly off.", "You press Request twice."],
  },
  gateway: {
    what: "The API gateway: the front door for every request from rider and driver apps.",
    why: "Sign-in checks and request limits happen once, before the expensive search starts.",
    input: "Your ride request.",
    inside: "Checks who you are, gives the request a unique ID so a double tap books once, and forwards it.",
    output: "A checked ride request.",
    risks: ["If it is down, nobody can request a ride."],
  },
  dispatch: {
    what: "The dispatch service runs the whole search: find drivers near you, rank them, offer the ride.",
    why: "One place decides who gets which ride, so two riders are never promised the same driver.",
    input: "Your pickup point and ride type.",
    inside: "Turns your pickup point into a hexagon cell, asks the driver index for nearby free drivers ring by ring, asks for road times for the best few, and sends offers.",
    output: "Ride offers to one or two drivers.",
    risks: ["Searching too wide wastes time; searching too narrow misses drivers."],
  },
  index: {
    what: "The driver index: an in-memory map from each hexagon cell to the free drivers inside it right now.",
    why: "Looking up a few cells is thousands of times cheaper than measuring the distance to every driver in the city.",
    input: "Location updates from drivers, and cell lookups from dispatch.",
    inside: "Keeps one small entry per driver (ID, cell, position, status, time). When a driver crosses into a new cell, the entry moves from the old cell's list to the new one.",
    output: "The free drivers in the cells dispatch asks about.",
    risks: ["If it falls behind, it offers drivers who have already moved or gone offline."],
  },
  eta: {
    what: "The ETA service works out how long each candidate driver would take to reach you by road.",
    why: "The nearest driver in a straight line may be across a river or on the wrong side of a one-way street.",
    input: "A few candidate drivers and your pickup point.",
    inside: "Runs a fast route search on a road map held in memory, using current traffic.",
    output: "A drive time for each candidate.",
    risks: ["Road-time lookups are expensive, so asking for too many slows every request."],
  },
  offers: {
    what: "The offer service sends the ride to the chosen drivers and waits for an answer.",
    why: "Drivers can decline or not answer, so offers need time limits and a fallback.",
    input: "The ranked shortlist of drivers.",
    inside: "Sends the offer to the top one or two drivers at once and starts a short timer. If nobody accepts in time, the next drivers on the list get it.",
    output: "Offers on drivers' phones, and accepts back.",
    risks: ["An offer to a driver whose phone has no signal is wasted time."],
  },
  drivers: {
    what: "Drivers, using the Uber driver app.",
    why: "A ride only exists once a driver accepts it.",
    input: "Ride offers.",
    inside: "Shows the offer with pickup distance and fare; the driver taps Accept or lets it expire. The app also sends its location every few seconds while online.",
    output: "Accepts, and a steady stream of location updates.",
    risks: ["Two drivers accept the same ride at the same moment.", "A driver goes offline mid-offer."],
  },
  trips: {
    what: "The ride record: the single source of truth for who is driving you.",
    why: "When two drivers accept within milliseconds, something has to decide, once and for all, who won.",
    input: "Accept requests from drivers.",
    inside: "Assigns a driver only if the ride is still 'offered', in one atomic step. The first accept changes the record; any later one finds it already taken.",
    output: "Your assigned driver, and 'ride taken' for anyone too late.",
    risks: ["Without the 'only if still offered' check, two drivers could both be told yes."],
  },
  loc: {
    what: "Location ingest receives the location every online driver's phone sends every few seconds.",
    why: "The driver index is only as good as its latest positions.",
    input: "Hundreds of thousands of location updates per second worldwide.",
    inside: "Checks each update, works out its hexagon cell, and passes it to the index server for that city. Out-of-order or very old updates are dropped.",
    output: "Fresh positions for the driver index.",
    risks: ["A flood of updates after an app release can overwhelm it."],
  },
};

export const uberFindADriver: TutorialInput = {
  slug: "uber-find-a-driver",
  platform: "uber",
  title: "How Uber finds you a driver",
  summary:
    "One feature, in depth: what happens in the few seconds between pressing Request and seeing a driver's name. Hexagon cells, a ring-by-ring search, offers to two drivers at once, and the one database rule that stops two drivers both getting your ride.",
  lastVerifiedAt: "2026-11-13",
  patterns: ["consistent-hashing", "idempotency", "cache-aside", "backpressure", "retry-with-jitter", "rate-limiting", "load-balancing"],
  feature: {
    name: "finding and dispatching a driver",
    question: "Thousands of riders press Request every second, and millions of drivers move every few seconds. How do you find the right free driver near each rider in under a second, make sure exactly one driver gets each ride, and keep the cost of searching low?",
  },
  sources: [
    {
      id: "uber-q4-2025",
      title: "Uber Announces Results for Fourth Quarter and Full Year 2025",
      publisher: "Uber Technologies, Inc.",
      url: "https://investor.uber.com/news-events/news/press-release-details/2026/Uber-Announces-Results-for-Fourth-Quarter-and-Full-Year-2025/default.aspx",
      kind: "official",
      publishedAt: null,
      accessedAt: "2026-11-13",
      note: "Released in February 2026. Trips include rides and deliveries.",
    },
    {
      id: "uber-q3-2026",
      title: "Uber Announces Results for Third Quarter 2026 (Form 8-K exhibit)",
      publisher: "Uber Technologies, Inc. (U.S. SEC filing)",
      url: "https://www.sec.gov/Archives/edgar/data/0001543151/000154315126000039/uberq326earningspressrelea.htm",
      kind: "official",
      publishedAt: "2026-11-04",
      accessedAt: "2026-11-13",
    },
    {
      id: "uber-h3",
      title: "H3: Uber's Hexagonal Hierarchical Spatial Index",
      publisher: "Uber Engineering Blog",
      url: "https://www.uber.com/en-US/blog/h3/",
      kind: "official",
      publishedAt: "2018-06-27",
      accessedAt: "2026-11-13",
      note: "Historical: describes 2018 use. Current internal use may differ.",
    },
    {
      id: "h3-restable",
      title: "Tables of Cell Statistics Across Resolutions",
      publisher: "H3 project documentation",
      url: "https://h3geo.org/docs/core-library/restable/",
      kind: "documentation",
      publishedAt: null,
      accessedAt: "2026-11-13",
    },
    {
      id: "h3-traversal",
      title: "Grid traversal functions",
      publisher: "H3 project documentation",
      url: "https://h3geo.org/docs/api/traversal/",
      kind: "documentation",
      publishedAt: null,
      accessedAt: "2026-11-13",
    },
    {
      id: "uber-matching",
      title: "Matching",
      publisher: "Uber Marketplace",
      url: "https://www.uber.com/us/en/marketplace/matching/",
      kind: "official",
      publishedAt: null,
      accessedAt: "2026-11-13",
    },
    {
      id: "uber-sim",
      title: "Gaining Insights in a Simulated Marketplace with Machine Learning at Uber",
      publisher: "Uber Engineering Blog",
      url: "https://www.uber.com/us/en/blog/simulated-marketplace/",
      kind: "official",
      publishedAt: null,
      accessedAt: "2026-11-13",
      note: "Describes matching in Uber's marketplace simulator.",
    },
  ],

  intro: {
    paragraphs: [
      "This tutorial follows one feature only: finding you a driver. It sounds simple until you count. Every second, thousands of people press Request, and millions of drivers are moving, each phone reporting its position every few seconds. For each request the system must find free drivers nearby, pick the right one, and make sure exactly one driver gets the ride, all in about a second.",
      "The naive approach, measuring the distance from you to every driver in the city, works for a hundred drivers and collapses at a hundred thousand. The real design is about doing as little work as possible: look only at the small area around you, grow it only if needed, ask for expensive road times only for the best few, and settle races between drivers with one careful database rule.",
      {
        text: "Uber has said it uses H3, a grid of hexagons, to optimise pricing and dispatch, and that it matches nearby riders and drivers together in short batches. It has not published its dispatch code, so the components and the numbers below are our own proposed design, labelled as such.",
        evidence: "inferred",
        sources: [],
      },
    ],
    known: [
      {
        text: "Uber says more than 200 million people use it every month, completing more than 40 million trips every day. In the third quarter of 2026 it reported 4.1 billion trips, up 16 percent on a year earlier. Trips include rides and deliveries.",
        evidence: "public",
        sources: ["uber-q4-2025", "uber-q3-2026"],
      },
      {
        text: "In 2018 Uber described H3, its open-source grid of hexagons, as built for optimising ride pricing and dispatch, with surge pricing calculated from supply and demand inside each hexagon. A hexagon has the same distance from its centre to every neighbour, which squares and triangles do not.",
        evidence: "public",
        sources: ["uber-h3"],
      },
      {
        text: "H3 has 16 resolutions; each finer resolution has cells one-seventh the area of the one above. At resolution 9 a cell averages about 0.105 square kilometres, with edges about 174 metres long. Its gridDisk function (formerly kRing) returns every cell within k steps of a starting cell.",
        evidence: "public",
        sources: ["uber-h3", "h3-restable", "h3-traversal"],
      },
      {
        text: "Uber says it does not simply pair each rider with the closest driver: shortly after a request it looks at nearby riders and drivers together, in a batch, and pairs them to lower average waiting time, because the closest driver is not always the quickest. In its marketplace simulator, matching uses constraints such as driver ETA and distance, then a bipartite matching algorithm to minimise average ETA.",
        evidence: "public",
        sources: ["uber-matching", "uber-sim"],
      },
    ],
    story: {
      title: "Imagine you are the rider",
      steps: [
        "It is 9:40 PM on a Friday outside a cinema in Bengaluru. The film just ended and hundreds of people open Uber at the same moment, including you.",
        "You press Request. The app shows 'Finding your driver'.",
        "Behind the scenes, your pickup point is turned into one small hexagon on the map. The system looks for free drivers in that hexagon, then in the ring of six hexagons around it, then the next ring, and stops as soon as it has a few.",
        "Of the four drivers it found, two look closest in a straight line. Road times show one of them is stuck behind a flyover; the other is three minutes away.",
        "The ride is offered to the two best drivers at once. Both tap Accept, twelve milliseconds apart. Only one of them gets your ride; the other sees 'Ride taken'.",
        "Less than two seconds after you pressed Request, you see your driver's name, car and a three-minute arrival time.",
        "In this tutorial we follow those two seconds. Why hexagons? How far should the search go? Why ask only a few drivers for road times? And how does the system make sure exactly one driver wins?",
      ],
    },
  },

  requirements: {
    functional: [
      "When you request a ride, the system finds free drivers of your ride type near your pickup point.",
      "Candidates are ranked by how long they would take to reach you by road, not by straight-line distance.",
      "The ride is offered to the best drivers; if nobody accepts in time, it moves on to the next ones.",
      "Exactly one driver is assigned to each ride, even when several accept at the same moment.",
      "Pressing Request twice creates one ride, not two.",
      "If no driver is found within a reasonable distance, you are told quickly instead of waiting forever.",
    ],
    nonFunctional: [
      { name: "Speed", meaning: "How long you wait for 'driver found'.", target: "The search itself well under a second; a driver usually within seconds." },
      { name: "Correctness", meaning: "No ride gets two drivers; no driver gets two rides.", target: "Zero double assignments, even under races." },
      { name: "Freshness", meaning: "Driver positions used for matching are recent.", target: "Positions no older than a few seconds." },
      { name: "Cost", meaning: "Work done per request.", target: "Only a few dozen drivers checked and a handful of road-time lookups per request." },
      { name: "Scale", meaning: "Behaviour at the busiest moments.", target: "Friday-night and festival peaks handled without slowing the search." },
    ],
    outOfScope: ["Fare and surge pricing", "Navigation during the ride", "Payment", "Driver sign-up"],
    terms: [
      { term: "H3 cell", meaning: "One hexagon of Uber's open-source H3 grid. Every point on Earth falls in exactly one cell at each resolution." },
      { term: "Ring", meaning: "All the cells at the same number of steps from a starting cell. Ring 1 is the six neighbours; ring 2 is the twelve cells around those." },
      { term: "Disk of k rings", meaning: "The starting cell plus all rings up to k. It holds 3k(k+1)+1 cells: 7 for k=1, 19 for k=2, 91 for k=5." },
      { term: "Driver index", meaning: "An in-memory map from each cell to the free drivers inside it." },
      { term: "ETA", meaning: "Estimated time of arrival: how long a driver would take to reach you by road." },
      { term: "Offer", meaning: "A ride shown to a driver, who can accept it within a short time limit." },
      { term: "Conditional update", meaning: "A database write that only happens if a condition is still true, such as 'the ride is still offered'." },
    ],
  },

  capacity: {
    intro:
      "Uber publishes trips per day; everything else here is an illustrative assumption. The sums show two things: the location stream is far bigger than the request stream, and the whole live driver map is small enough to keep in memory.",
    assumptions: [
      { label: "Trips per day", value: TRIPS_PER_DAY, unit: "trips", note: "Uber says more than 40 million; includes deliveries", evidence: "public", sources: ["uber-q4-2025"] },
      { label: "Busiest hour compared with the average", value: PEAK, unit: "times" },
      { label: "Ride requests per completed trip (retries, cancellations)", value: REQUESTS_PER_TRIP, unit: "requests" },
      { label: "Drivers online worldwide at the busiest time", value: DRIVERS_ONLINE, unit: "drivers" },
      { label: "How often a driver's phone sends its location", value: UPDATE_SEC, unit: "seconds" },
      { label: "How often a moving driver crosses into a new cell", value: CELL_CHANGE_SEC, unit: "seconds", note: "A resolution-9 cell is about 350 m across; at city speeds that takes under a minute" },
      { label: "Memory for one driver's entry in the index", value: BYTES_PER_DRIVER, unit: "bytes", note: "ID, cell, position, status and time" },
    ],
    steps: [
      { label: "Average trips starting per second", formula: "trips per day ÷ seconds in a day", working: "40,000,000 ÷ 86,400", result: r(avgTrips, 1), unit: "trips/s" },
      { label: "Trips per second at the busiest hour", formula: "average × peak multiplier", working: "463.0 × 3", result: r(peakTrips, 1), unit: "trips/s" },
      { label: "Ride requests per second at the peak", formula: "peak trips × requests per trip", working: "1,388.9 × 1.5", result: r(peakRequests, 1), unit: "requests/s" },
      { label: "Location updates per second", formula: "drivers online ÷ update interval", working: "2,000,000 ÷ 4", result: r(locPerSec), unit: "updates/s" },
      { label: "Drivers changing cell per second", formula: "drivers online ÷ seconds per cell", working: "2,000,000 ÷ 42", result: r(cellChanges), unit: "moves/s" },
      { label: "Memory for the whole live driver index", formula: "drivers × bytes per entry", working: "2,000,000 × 64 bytes", result: r(indexMb), unit: "MB" },
    ],
    takeaways: [
      "Location updates outnumber ride requests by more than 200 to 1. The driver index is built for writes, not reads.",
      "Only about one update in ten moves a driver to a new cell. The rest just refresh a position, which is a cheap in-place change.",
      "The live index for every online driver in the world fits in about 128 MB. Memory is not the problem; it is split by city so each city's searches and updates run on their own servers.",
    ],
    calculator: { avgRps: 700, peakMultiplier: 3, rpsPerServer: 300, utilization: 0.6 },
  },

  costs: {
    intro:
      "Here is the same feature built two ways, for one busy city (20,000 drivers online) and for the whole location stream. The naive design measures everything; the optimised one looks only where it has to. Every number is an illustrative assumption.",
    items: [
      { label: "Drivers checked per ride request", unit: "drivers", naive: 20_000, optimised: 57, how: "Naive: measure the distance to every online driver in the city. Optimised: read only the cells within 2 rings of you (19 cells, about 3 drivers each at peak)." },
      { label: "Road-time (ETA) lookups per request", unit: "lookups", naive: 57, optimised: 5, how: "Naive: ask the routing service for every nearby driver. Optimised: sort by straight-line distance first and ask for road times only for the best 5." },
      { label: "Offers sent per request", unit: "offers", naive: 30, optimised: 2, how: "Naive: broadcast to every nearby driver and let them fight. Optimised: offer to the best two at once, then the next two if nobody accepts." },
      { label: "Moves between cell lists per second (worldwide)", unit: "moves/s", naive: 500_000, optimised: 47_619, how: "Naive: remove each driver from its cell list and insert it again on every location update. Optimised: move a driver between lists only when it crosses into a new cell; every other update just overwrites the position in place, which is cheap." },
      { label: "Durable location writes per second", unit: "writes/s", naive: 500_000, optimised: 66_667, how: "Naive: save every location update to the database. Optimised: matching reads from memory; positions are saved every 30 seconds for history and support." },
    ],
    takeaway:
      "The big saving is not a faster computer; it is not doing the work. Hexagon cells turn 'search the city' into 'read a few small lists', and a short shortlist keeps the expensive steps, road times and offers, to a handful per request.",
  },

  architecture: {
    intro:
      "Here is your request from pressing Request to seeing your driver. The driver index answers 'who is free near this cell' from memory; the ride record settles who wins. Start with the simple view, then the detailed view, and press Send request to follow your ride.",
    workflow: {
      id: "dispatch",
      title: "From Request to 'Driver found'",
      summary: "One ride request, through the ring search, the shortlist, the offers and the accept race.",
      nodes: [
        { id: "you", label: "You", kind: "user", col: 0, row: 0, explain: X.you },
        { id: "gateway", label: "API gateway", kind: "edge", col: 1, row: 0, explain: X.gateway },
        { id: "dispatch", label: "Dispatch service", kind: "service", col: 2, row: 0, explain: X.dispatch },
        { id: "index", label: "Driver index (H3 cells)", kind: "cache", col: 3, row: 0, tags: ["cache"], explain: X.index },
        { id: "eta", label: "ETA service", kind: "service", col: 3, row: 1, explain: X.eta },
        { id: "offers", label: "Offer service", kind: "service", col: 2, row: 1, tags: ["retry"], explain: X.offers },
        { id: "drivers", label: "Drivers", kind: "user", col: 1, row: 1, explain: X.drivers },
        { id: "trips", label: "Ride record", kind: "database", col: 0, row: 1, tags: ["transaction"], explain: X.trips },
        { id: "loc", label: "Location ingest", kind: "queue", col: 1, row: 2, tags: ["queue"], explain: X.loc },
        { id: "next", label: "Next drivers", kind: "user", col: 2, row: 2, failureOnly: true, explain: X.drivers },
      ],
      simple: [
        { node: "you", text: "You press Request outside the cinema." },
        { node: "dispatch", text: "Dispatch turns your pickup point into a hexagon cell." },
        { node: "index", text: "It searches your cell, then the rings around it, until it finds a few free drivers." },
        { node: "offers", text: "The best two drivers by road time get the offer." },
        { node: "drivers", text: "Both tap Accept, milliseconds apart." },
        { node: "trips", text: "The ride record accepts the first one only." },
        { node: "you", text: "You see your driver and a three-minute arrival time." },
      ],
      detailed: [
        { node: "you", text: "You press Request. The app sends your pickup point and ride type." },
        { node: "gateway", text: "The gateway checks who you are and tags the request with a unique ID, so a double tap creates one ride." },
        { node: "dispatch", text: "Dispatch converts your pickup point into its resolution-9 hexagon cell." },
        { node: "index", text: "It reads the free drivers in your cell (ring 0), then ring 1, then ring 2, stopping once it has at least four. Here: 4 drivers in 19 cells." },
        { node: "eta", from: "dispatch", text: "The four are sorted by straight-line distance; road times are fetched only for them. One is behind a flyover, 9 minutes away; another is 3 minutes away." },
        { node: "offers", from: "dispatch", text: "The two quickest drivers get the offer at the same time, with a 15-second timer." },
        { node: "drivers", text: "Driver A taps Accept. Twelve milliseconds later, so does Driver B." },
        { node: "trips", text: "Each accept tries 'assign me only if the ride is still offered'. A's succeeds; B's finds it taken and B sees 'Ride taken'." },
        { node: "you", text: "You see Driver A's name, car and a three-minute arrival time." },
        { node: "loc", from: "drivers", async: true, text: "Meanwhile every online driver's phone keeps sending its location every few seconds." },
        { node: "index", from: "loc", async: true, text: "Ingest updates each driver's position in the index, moving the entry only when the driver crosses into a new cell." },
      ],
      failures: [
        {
          id: "no-drivers",
          title: "No free driver within five rings",
          node: "index",
          what: "Late at night on the edge of the city, rings 0 to 5 (91 cells, about 9.6 km²) contain no free driver.",
          userSees: "Within a second or two: 'No drivers nearby', with an option to wait or try another ride type. You are not left on 'Finding your driver' for minutes.",
          detect: "The ring limit is reached with fewer drivers than needed.",
          steps: [
            { node: "dispatch", from: "index", text: "Dispatch stops at the ring limit instead of searching the whole city." },
            { node: "you", from: "dispatch", text: "You are told straight away. The shortage in your area is recorded, which is the kind of supply-and-demand signal surge pricing responds to." },
          ],
        },
        {
          id: "nobody-accepts",
          title: "Both drivers ignore the offer",
          node: "offers",
          what: "The two drivers who got your offer do not answer within 15 seconds.",
          userSees: "'Finding your driver' continues for a few more seconds, then a driver is found. You do not request again.",
          detect: "The offer timer expires with no accept.",
          steps: [
            { node: "offers", from: "drivers", text: "The offers expire and are withdrawn from both phones." },
            { node: "next", from: "offers", text: "The next two drivers on the shortlist get the offer. The search does not start again from scratch." },
            { node: "trips", from: "next", text: "One of them accepts and the ride record assigns them." },
          ],
        },
        {
          id: "index-restart",
          title: "A city's index server restarts",
          node: "index",
          what: "The server holding one city's driver index crashes and restarts with an empty map.",
          userSees: "For a few seconds, searches find fewer drivers than usual. Then everything is normal.",
          detect: "The index server stops answering health checks; a standby takes over.",
          steps: [
            { node: "loc", from: "index", text: "Every online driver sends a location within the next few seconds anyway." },
            { node: "index", from: "loc", text: "The new index fills itself from those updates. Nothing needs restoring from a database, because positions older than a few seconds are useless for matching." },
          ],
        },
      ],
    },
  },

  workflows: [
    {
      id: "race",
      title: "Two drivers accept at the same moment",
      summary: "How one conditional update gives your ride to exactly one driver.",
      nodes: [
        { id: "offers", label: "Offer service", kind: "service", col: 0, row: 0, explain: X.offers },
        { id: "drivera", label: "Driver A", kind: "user", col: 1, row: 0, explain: X.drivers },
        { id: "driverb", label: "Driver B", kind: "user", col: 1, row: 1, explain: X.drivers },
        { id: "accept", label: "Accept handler", kind: "service", col: 2, row: 0, tags: ["retry"], explain: {
          what: "The service that receives a driver's Accept and tries to claim the ride.",
          why: "Accepts arrive from many phones at once; one place must apply the same rule to all of them.",
          input: "Accept requests, each with the driver, the ride and a unique accept ID.",
          inside: "Runs one conditional update on the ride record and tells the driver whether they won.",
          output: "'Ride is yours' or 'Ride taken'.",
          risks: ["A slow network makes a driver's phone send the same accept twice."],
        } },
        { id: "trips", label: "Ride record", kind: "database", col: 3, row: 0, tags: ["transaction"], explain: X.trips },
        { id: "you", label: "You", kind: "user", col: 3, row: 1, explain: X.you },
      ],
      simple: [
        { node: "offers", text: "Your ride is offered to Driver A and Driver B." },
        { node: "drivera", text: "Driver A taps Accept first." },
        { node: "trips", text: "The ride is still offered, so it is assigned to A." },
        { node: "driverb", from: "trips", text: "Driver B's accept arrives a moment later and is told 'Ride taken'." },
        { node: "you", from: "trips", text: "You see Driver A." },
      ],
      detailed: [
        { node: "drivera", from: "offers", text: "The offer reaches Driver A's phone." },
        { node: "driverb", from: "offers", text: "The same offer reaches Driver B at the same time." },
        { node: "accept", from: "drivera", text: "A taps Accept. The request carries a unique accept ID." },
        { node: "trips", text: "Assign driver A where the ride is still 'offered'. One row changes: A has won." },
        { node: "accept", from: "driverb", text: "Twelve milliseconds later, B's accept arrives." },
        { node: "trips", text: "The same update for B changes zero rows, because the ride is no longer 'offered'." },
        { node: "driverb", from: "accept", text: "B is told 'Ride taken' and goes back to waiting for the next offer." },
        { node: "you", from: "trips", text: "You see Driver A's details." },
      ],
      failures: [
        {
          id: "double-tap",
          title: "A's phone sends the same accept twice",
          node: "accept",
          what: "A's network is slow, so the app retries the accept after a timeout.",
          userSees: "Nothing unusual: A is assigned once.",
          detect: "A second accept with an accept ID that has already been processed.",
          steps: [
            { node: "trips", from: "accept", text: "The second attempt finds the ride already assigned to A with the same accept ID, and simply returns 'Ride is yours' again." },
            { node: "drivera", from: "accept", text: "A's app gets the same answer twice and shows it once." },
          ],
        },
      ],
    },
    {
      id: "freshness",
      title: "Keeping the driver map fresh",
      summary: "How half a million location updates a second keep the index current without overwhelming it.",
      nodes: [
        { id: "phones", label: "Driver phones", kind: "user", col: 0, row: 0, explain: X.drivers },
        { id: "loc", label: "Location ingest", kind: "service", col: 1, row: 0, explain: X.loc },
        { id: "stream", label: "Per-city stream", kind: "queue", col: 2, row: 0, tags: ["queue"], explain: {
          what: "A stream of location updates, split by city.",
          why: "Each city's index server reads only its own city's updates, so a busy city does not slow down a quiet one.",
          input: "Checked location updates.",
          inside: "Keeps updates in order for each driver and lets the index server read them as fast as it can.",
          output: "A steady flow of updates per city.",
          risks: ["If an index server falls behind, its part of the stream grows."],
        } },
        { id: "index", label: "City driver index", kind: "cache", col: 3, row: 0, tags: ["cache"], explain: X.index },
        { id: "history", label: "Location history", kind: "database", col: 3, row: 1, explain: {
          what: "A durable store of where drivers have been.",
          why: "Needed for trip receipts, support and safety questions, but not for matching.",
          input: "One saved position per driver every 30 seconds, plus every position during a trip.",
          inside: "Writes positions in time order, kept for a set period.",
          output: "Trip routes and location history on request.",
          risks: ["Writing every single update here would cost far more than the matching itself."],
        } },
      ],
      simple: [
        { node: "phones", text: "Every online driver's phone sends its location every 4 seconds." },
        { node: "stream", text: "Updates are split by city." },
        { node: "index", text: "Each city's index updates driver positions in memory." },
      ],
      detailed: [
        { node: "phones", text: "Two million phones each send a location every 4 seconds: about 500,000 updates per second." },
        { node: "loc", text: "Ingest drops updates that are out of order or older than a few seconds, and works out each update's cell." },
        { node: "stream", text: "Updates go into the stream for their city." },
        { node: "index", text: "The city's index refreshes the driver's position in place. Only if the cell changed (about one update in ten) does it move the driver to another cell's list." },
        { node: "history", from: "loc", async: true, text: "Separately, one position every 30 seconds per driver is saved for history." },
      ],
      failures: [
        {
          id: "flood",
          title: "A flood of updates after an app release",
          node: "stream",
          what: "A bug in a new driver app sends location every second instead of every four.",
          userSees: "Nothing, if the system protects itself: matching keeps working.",
          detect: "Updates per driver jump; the city streams grow.",
          steps: [
            { node: "loc", from: "stream", text: "Ingest keeps only the newest update per driver in each short window and drops the rest. Older positions are worthless anyway." },
            { node: "index", from: "stream", text: "The index stays current because it now receives at most one update per driver per window." },
          ],
        },
      ],
    },
  ],

  database: {
    intro:
      "Matching reads only memory. The durable stores hold what must survive: rides, offers and history. Positions used for matching are kept for seconds, not stored forever.",
    entities: [
      { name: "Driver entry (in memory)", purpose: "One online driver in a city's index.", fields: [
        { name: "driver_id", type: "id" }, { name: "cell", type: "H3 cell ID", note: "resolution 9" }, { name: "lat, lng", type: "numbers" }, { name: "status", type: "free, offered or on trip" }, { name: "updated_at", type: "time" },
      ], relations: ["Listed under exactly one Cell"] },
      { name: "Cell (in memory)", purpose: "The free drivers inside one hexagon.", fields: [
        { name: "cell", type: "H3 cell ID", note: "key" }, { name: "driver_ids", type: "set of IDs" },
      ], relations: ["Read by the ring search; updated when drivers cross cells"] },
      { name: "Ride", purpose: "One ride request and its assigned driver.", fields: [
        { name: "ride_id", type: "id", note: "primary key" }, { name: "request_id", type: "text", note: "unique, stops double requests" }, { name: "pickup_cell", type: "H3 cell ID" }, { name: "state", type: "searching, offered, accepted or cancelled" }, { name: "driver_id", type: "id", note: "set once, by the conditional update" },
      ], relations: ["Has many Offers; gets one Driver"] },
      { name: "Offer", purpose: "One offer of a ride to one driver.", fields: [
        { name: "ride_id, driver_id", type: "ids", note: "together, the key" }, { name: "sent_at, expires_at", type: "times" }, { name: "result", type: "accepted, taken, declined or expired" },
      ], relations: ["Belongs to a Ride"] },
      { name: "Location history", purpose: "Saved positions for receipts and support.", fields: [
        { name: "driver_id", type: "id" }, { name: "at", type: "time" }, { name: "lat, lng", type: "numbers" },
      ], relations: ["Written every 30 seconds per driver, or more often during a trip"] },
    ],
    why: [
      "The live index lives in memory, split by city, because it changes hundreds of thousands of times a second and is only useful for a few seconds.",
      "The ride's driver is set by a conditional update ('only if still offered'), so the database itself guarantees one winner, whatever order the accepts arrive in.",
      "Offers are recorded with their result, so support can answer 'why did my driver change?' and the system can measure how often drivers decline.",
    ],
  },

  decisions: [
    {
      id: "hexagons",
      title: "Search ring by ring on a hexagon grid, and stop early",
      problem: "Measuring the distance from every rider to every driver in a big city means tens of thousands of checks per request, thousands of times a second.",
      solution: "Put every driver in an H3 hexagon cell. For each request, read your cell, then each surrounding ring in turn, and stop as soon as there are enough drivers or a ring limit is reached. Uber has said it built H3 for pricing and dispatch; the ring limit is our own choice.",
      how: "A disk of k rings has 3k(k+1)+1 cells: 7 for one ring, 19 for two, 91 for five. Each cell is a small list in memory. Hexagons work well because all six neighbours are the same distance from the centre, so rings approximate circles.",
      where: "Dispatch service and the in-memory driver index.",
      tradeoff: "Rings are only an approximation of road distance, so the shortlist still needs real road times. In return, a request touches a few dozen drivers instead of tens of thousands. Press Find drivers below and change the scenario: on a busy evening the search stops at ring 1; late at night it runs to the limit.",
      demo: "hex-ring",
    },
    {
      id: "shortlist",
      title: "Ask for road times only for a short shortlist",
      problem: "Road-time lookups are the most expensive step, and the closest driver in a straight line may be on the wrong side of a river.",
      solution: "Rank the drivers from the ring search by straight-line distance, and ask the ETA service only about the best few, about five.",
      how: "The ring search returns perhaps dozens of drivers. Sorting them by straight-line distance costs almost nothing; the five best go to the ETA service, and the final ranking uses road time.",
      where: "Dispatch and the ETA service.",
      tradeoff: "Very occasionally the truly quickest driver is outside the shortlist. Cutting road-time lookups from dozens to five per request is worth that.",
    },
    {
      id: "race",
      title: "Offer to two drivers, and let the database pick one winner",
      problem: "Offering to one driver at a time is slow when drivers ignore offers; offering to several risks two drivers both being told the ride is theirs.",
      solution: "Offer to the best two at once, and assign the ride with one conditional update: set the driver only if the ride is still 'offered'.",
      how: "The update changes one row for the first accept and zero rows for any later one. Zero rows means 'Ride taken'. Each accept carries a unique ID, so a retried accept from the winner gets the same answer instead of an error.",
      where: "Offer service, accept handler and the ride record.",
      tradeoff: "The second driver occasionally sees 'Ride taken', which is mildly annoying. In return you get a driver faster and there are never two drivers on one ride. Play both versions below to see the race.",
      demo: "accept-race",
    },
    {
      id: "batch",
      title: "Match riders in short batches, not one by one",
      problem: "Giving each rider the closest driver the moment they ask can leave the next rider with a driver far away.",
      solution: "Uber says it looks at nearby riders and drivers together shortly after a request and pairs them to lower the average wait. Hold requests for a second or two in busy areas and match them all at once.",
      how: "Within a short window, build a table of road times from each free driver to each waiting rider, and choose the pairs with the lowest total waiting time (a bipartite matching problem).",
      where: "Dispatch, in busy cells.",
      tradeoff: "Each rider waits up to a second or two longer before matching, and one rider may get a slightly further driver, but the average wait for everyone drops. Compare both methods below.",
      demo: "batch-match",
    },
    {
      id: "memory-index",
      title: "Keep the live driver map in memory, split by city",
      problem: "Half a million location updates a second would overwhelm any database if each one were written to disk and every search read from disk.",
      solution: "Keep each city's driver index in the memory of its own servers. Save positions to durable storage only every 30 seconds, for history.",
      how: "The whole world's index is about 128 MB at 64 bytes per driver, so size is not the issue: splitting by city spreads the update and search load, and a busy city cannot slow a quiet one. After a restart, the index refills itself from the next round of location updates.",
      where: "Location ingest, per-city streams and index servers.",
      tradeoff: "A restart loses a few seconds of positions. Positions that old are useless for matching anyway, so nothing important is lost.",
    },
  ],

  failures: [
    {
      title: "Two drivers both think they have the ride",
      what: "Accepts are handled with read-then-write instead of a conditional update.",
      userSees: "Two cars come for you; one is cancelled later.",
      detect: "Rides with more than one accepted offer.",
      recover: "Keep the first assignment and tell the other driver.",
      prevent: "Assign only with 'set the driver if still offered'. Test by firing many simultaneous accepts at one ride.",
    },
    {
      title: "Matching with stale positions",
      what: "The index falls behind the location stream during a spike.",
      userSees: "Drivers offered to you are further away than the app said.",
      detect: "The age of the newest update in each city's index grows.",
      recover: "Drop old updates and keep only the newest per driver.",
      prevent: "Alert on index lag per city and add capacity to busy cities before big events.",
    },
    {
      title: "Search runs too wide",
      what: "With no ring limit, a quiet area searches further and further out.",
      userSees: "A very long wait, then a driver 20 minutes away.",
      detect: "Searches reaching high ring numbers.",
      recover: "Stop at the ring limit and tell the rider early.",
      prevent: "Cap the rings (here 5) and use the shortage signal to bring drivers into the area.",
    },
    {
      title: "Hot cell at a big event",
      what: "Thousands of requests come from the same few cells as a stadium empties.",
      userSees: "Slower matching around the venue.",
      detect: "Requests per cell far above normal.",
      recover: "Batch requests in those cells and widen the search ring by ring.",
      prevent: "Plan pickup zones for big venues and add index capacity for that city in advance.",
    },
    {
      title: "Double request",
      what: "You tap Request twice on a slow connection.",
      userSees: "One ride, not two.",
      detect: "A second request with the same request ID.",
      recover: "Return the existing ride.",
      prevent: "A unique request ID created by the app and enforced by the database.",
    },
  ],

  recap: {
    decisions: [
      { decision: "Hexagon cells and ring search with a limit", why: "A few dozen drivers checked instead of thousands.", cost: "Rings only approximate road distance." },
      { decision: "Road times for a shortlist of five", why: "Expensive lookups kept to a handful.", cost: "Rarely misses the true quickest driver." },
      { decision: "Offer to two, conditional update decides", why: "Faster matches, never two drivers.", cost: "The loser sees 'Ride taken'." },
      { decision: "Short batches in busy areas", why: "Lower average wait for everyone.", cost: "A second or two of extra delay." },
      { decision: "In-memory index split by city", why: "Handles half a million updates a second.", cost: "A restart loses a few seconds of positions." },
    ],
    questions: [
      { q: "Why hexagons instead of squares?", a: "Every neighbour of a hexagon is the same distance from its centre, so rings of hexagons approximate circles evenly. Squares have neighbours at two different distances (edges and corners). Uber's H3 uses hexagons for exactly this reason." },
      { q: "How far should the driver search go?", a: "Start with the rider's cell and add one ring at a time until there are enough candidates, then stop. Set a ring limit (here 5 rings, 91 cells, about 9.6 km² at resolution 9) so a quiet area answers quickly with 'no drivers' instead of searching the whole city." },
      { q: "How do you stop two drivers getting the same ride?", a: "Assign the driver with a conditional update: set the driver only if the ride is still 'offered'. The database applies it to one accept at a time, so the first changes one row and every later one changes zero rows and is told the ride is taken." },
      { q: "Why not always give the closest driver?", a: "Matching one rider at a time can leave the next rider with a distant driver. Matching nearby riders and drivers together in a short batch lowers the average wait, which Uber says is how it approaches matching." },
      { q: "Where does the driver map live, and how big is it?", a: "In memory, split by city. At about 64 bytes per driver, two million online drivers need only about 128 MB. The challenge is the update rate, about half a million a second, not the size." },
    ],
  },
};
