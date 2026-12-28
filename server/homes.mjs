// Four invented listings. The map points are ordinary public streets, so the
// facts are real, but no real landlord, agent or home is described.
export const CHECKS = [
  { id: "tap", ask: "The kitchen tap with the water running" },
  { id: "damp", ask: "The bathroom ceiling and the top of the walls" },
  { id: "lock", ask: "The front door lock, from the inside" },
];
const [TAP, , LOCK] = CHECKS;

export const HOMES = [
  {
    id: "arroios", tiles: [["Size", "52 m²"], ["Rooms", "1 bedroom"], ["Listing claims", "5 min to metro"]],
    title: "Sunny one‑bed in Arroios", city: "Lisbon",
    rent: "\u20ac980 a month", deposit: "\u20ac1,960",
    claims: "Bright one-bedroom flat. 5 minutes' walk to the metro. New kitchen, no damp, secure front door.",
    needs: "I start work in the city centre and don't drive. I must be within a 15 minute walk of the metro. "
      + "I need running water that works, no damp, and a front door that locks.",
    checks: CHECKS, lat: 38.7317, lon: -9.1318,
  },
  {
    id: "ajuda", tiles: [["Size", "31 m²"], ["Rooms", "Studio"], ["Listing claims", "8 min to metro"]],
    title: "Quiet studio in Ajuda", city: "Lisbon",
    rent: "\u20ac760 a month", deposit: "\u20ac1,520",
    claims: "Calm studio with a river view. 8 minutes' walk to the metro. Freshly painted, ready to move in.",
    needs: "I don't drive. I must be within a 15 minute walk of the metro, and the water and front door lock must work.",
    checks: CHECKS, lat: 38.7093, lon: -9.1985,
  },
  {
    id: "neukolln", tiles: [["Size", "64 m²"], ["Rooms", "2 rooms"], ["Listing claims", "Very quiet"]],
    title: "Silent old flat in Neuk\u00f6lln", city: "Berlin",
    rent: "\u20ac1,050 a month", deposit: "\u20ac3,150",
    claims: "High ceilings, wooden floors and a very quiet street. Perfect for light sleepers.",
    needs: "I work nights and sleep in the day. I must be at least 200 metres from any railway or motorway.",
    checks: CHECKS, lat: 52.4699, lon: 13.4405,
  },
  {
    id: "kensington", tiles: [["Size", "58 m²"], ["Rooms", "1 bedroom"], ["Listing claims", "Near hospitals"]],
    title: "Brick upstairs flat in Kensington", city: "Toronto",
    rent: "C$2,100 a month", deposit: "C$2,100",
    claims: "Upper floor of a brick house. Walk to the big downtown hospitals. Kitchen works, solid front door.",
    needs: "I'm a nurse on early shifts. A hospital must be within a 25 minute walk. "
      + "The kitchen tap must run and the front door must lock.",
    checks: [TAP, LOCK], lat: 43.6556, lon: -79.3995,
  },
];
