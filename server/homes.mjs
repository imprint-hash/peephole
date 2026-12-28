// Two invented listings. The map points are ordinary public streets, so the
// facts are real, but no real landlord, agent or home is described.
export const HOMES = [
  {
    id: "arroios",
    title: "Sunny one-bed in Arroios",
    city: "Lisbon",
    rent: "€980 a month", deposit: "€1,960",
    claims: "Bright one-bedroom flat. 5 minutes' walk to the metro. New kitchen, no damp, secure front door.",
    lat: 38.7317, lon: -9.1318,
  },
  {
    id: "ajuda",
    title: "Quiet studio in Ajuda",
    city: "Lisbon",
    rent: "€760 a month", deposit: "€1,520",
    claims: "Calm studio with a view. 8 minutes' walk to the metro. Freshly painted, ready to move in.",
    lat: 38.7093, lon: -9.1985,
  },
];

export const NEEDS = "I start work in the city centre and don't drive. I must be within a 15 minute walk of the metro. "
  + "I need running water that works, no damp, and a front door that locks.";

export const CHECKS = [
  { id: "tap", ask: "The kitchen tap with the water running" },
  { id: "damp", ask: "The bathroom ceiling and the top of the walls" },
  { id: "lock", ask: "The front door lock, from the inside" },
];
