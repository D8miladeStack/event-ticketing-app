export const mockEvents = [
  {
    id: 'event-lagos-tech',
    title: 'Lagos Tech Meetup',
    city: 'Lagos',
    venue: 'Civic Centre',
    description: 'Meet builders, founders and technology teams for an evening of talks and conversation.',
    startsAt: '2026-12-05T17:00:00.000Z',
    status: 'published',
    tiers: [
      {
        id: 'tier-lagos-general',
        name: 'General',
        priceCents: 250000,
        capacity: 3,
        sold: 0
      },
      {
        id: 'tier-lagos-vip',
        name: 'VIP',
        priceCents: 500000,
        capacity: 2,
        sold: 1
      }
    ]
  },
  {
    id: 'event-abuja-jazz',
    title: 'Abuja Jazz Night',
    city: 'Abuja',
    venue: 'Unity Jazz Hall',
    description: 'An intimate night of live jazz featuring local musicians and a welcoming listening room.',
    startsAt: '2026-12-05T20:00:00.000Z',
    status: 'published',
    tiers: [
      {
        id: 'tier-abuja-general',
        name: 'General',
        priceCents: 150000,
        capacity: 30,
        sold: 25
      },
      {
        id: 'tier-abuja-balcony',
        name: 'Balcony',
        priceCents: 400000,
        capacity: 3,
        sold: 3
      }
    ]
  },
  {
    id: 'event-enugu-comedy',
    title: 'Enugu Comedy Night',
    city: 'Enugu',
    venue: 'Coal City Theatre',
    description: 'A line-up of Enugu comedians brings an easy-going night of stand-up to the theatre.',
    startsAt: '2026-12-02T18:00:00.000Z',
    status: 'published',
    tiers: [
      {
        id: 'tier-enugu-front-row',
        name: 'Front Row',
        priceCents: 300000,
        capacity: 10,
        sold: 9
      },
      {
        id: 'tier-enugu-standard',
        name: 'Standard',
        priceCents: 120000,
        capacity: 20,
        sold: 12
      }
    ]
  },
  {
    id: 'event-ibadan-open-house',
    title: 'Ibadan Community Open House',
    city: 'Ibadan',
    venue: 'Mapo Community Grounds',
    description: 'Meet your neighbours, explore local community projects and enjoy a relaxed open house.',
    startsAt: '2026-12-12T10:00:00.000Z',
    status: 'published',
    tiers: [
      {
        id: 'tier-ibadan-community',
        name: 'Community',
        priceCents: 0,
        capacity: 50,
        sold: 0
      }
    ]
  }
];
