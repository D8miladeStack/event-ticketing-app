const DEMO_ORGANIZER_ID = 'gather-community-organizer';

/**
 * Seed a public demo catalogue through the same event/tier/publish services
 * used by real organizers. The in-memory event store is rebuilt at startup,
 * so this function is idempotent within a running application.
 */
export async function seedDemoEvents(eventService, repository) {
  if (!eventService || !repository || typeof repository.listEvents !== 'function') {
    throw new TypeError('Demo event seeding requires the event service and repository.');
  }

  const existingEvents = await repository.listEvents();
  if (existingEvents.length > 0) {
    return { seeded: false, count: existingEvents.length };
  }

  const events = [
    {
      title: 'Lagos Rhythm & Roots Festival', category: 'Music', city: 'Lagos', venue: 'Muri Okunola Park',
      startsAt: '2027-01-09T16:00:00.000Z',
      description: 'An open-air celebration of Afrobeats, highlife, live percussion and the sounds shaping contemporary Nigerian music.',
      tiers: [['Early Bird', 500000, 180], ['Regular', 750000, 320], ['VIP Garden', 1500000, 60]]
    },
    {
      title: 'The Lagos Creative Market', category: 'Arts & Culture', city: 'Lagos', venue: 'Landmark Centre, Victoria Island',
      startsAt: '2027-01-16T10:00:00.000Z',
      description: 'Meet independent makers, illustrators, fashion labels and homegrown creative businesses in one lively marketplace.',
      tiers: [['General Entry', 300000, 450], ['Workshop Pass', 800000, 90], ['VIP Preview', 1200000, 40]]
    },
    {
      title: 'Naija Tech Builders Summit', category: 'Technology', city: 'Lagos', venue: 'Eko Convention Centre',
      startsAt: '2027-01-21T08:30:00.000Z',
      description: 'A practical gathering for founders, engineers, product teams and students exploring the next wave of African technology.',
      tiers: [['Student', 1000000, 220], ['Standard', 2500000, 300], ['Founder Circle', 5000000, 45]]
    },
    {
      title: 'Abuja Food & Culture Weekend', category: 'Food & Drink', city: 'Abuja', venue: 'Jabi Lake Mall Event Grounds',
      startsAt: '2027-01-23T12:00:00.000Z',
      description: 'Taste regional Nigerian dishes, discover emerging food brands and enjoy cooking demonstrations from local chefs.',
      tiers: [['Day Pass', 400000, 260], ['Tasting Pass', 900000, 140], ['Premium Table', 2500000, 24]]
    },
    {
      title: 'Port Harcourt Comedy Social', category: 'Comedy', city: 'Port Harcourt', venue: 'Aztech Arcum',
      startsAt: '2027-01-30T18:00:00.000Z',
      description: 'A night of stand-up, sharp storytelling and good company featuring rising comedians from the Niger Delta.',
      tiers: [['Regular', 500000, 240], ['Front Row', 1000000, 80], ['Meet & Greet', 1800000, 25]]
    },
    {
      title: 'Ibadan Book & Ideas Fair', category: 'Education', city: 'Ibadan', venue: 'International Conference Centre, University of Ibadan',
      startsAt: '2027-02-03T09:00:00.000Z',
      description: 'A welcoming fair for readers, writers, publishers and curious minds, with author conversations and practical writing sessions.',
      tiers: [['Visitor', 200000, 500], ['Talks & Workshops', 600000, 130], ['Publisher Lounge', 1000000, 35]]
    },
    {
      title: 'Enugu Live Sessions', category: 'Music', city: 'Enugu', venue: 'Michael Okpara Square',
      startsAt: '2027-02-06T17:00:00.000Z',
      description: 'An evening of live bands, acoustic sets and contemporary sounds from artists across the South-East.',
      tiers: [['Standard', 350000, 300], ['Premium', 800000, 100], ['Backstage', 1600000, 30]]
    },
    {
      title: 'Women Who Build Nigeria', category: 'Business', city: 'Lagos', venue: 'Four Points by Sheraton, Oniru',
      startsAt: '2027-02-10T09:00:00.000Z',
      description: 'A day of candid conversations, practical workshops and networking for women building businesses and careers.',
      tiers: [['Community', 1200000, 160], ['Professional', 2500000, 120], ['Executive', 4500000, 35]]
    },
    {
      title: 'Kano Heritage & Craft Expo', category: 'Arts & Culture', city: 'Kano', venue: 'Murtala Mohammed Library Complex',
      startsAt: '2027-02-13T10:00:00.000Z',
      description: 'Explore northern Nigerian craft, textiles, design, traditional techniques and the people keeping local heritage alive.',
      tiers: [['General', 250000, 350], ['Guided Tour', 500000, 100], ['Patron', 1000000, 30]]
    },
    {
      title: 'Calabar Wellness Reset', category: 'Wellness', city: 'Calabar', venue: 'Tinapa Lakeside Hotel Grounds',
      startsAt: '2027-02-14T07:00:00.000Z',
      description: 'A refreshing morning of movement, mindfulness, healthy food and conversations about everyday wellbeing.',
      tiers: [['Morning Pass', 350000, 180], ['Full Experience', 750000, 100], ['Wellness Plus', 1200000, 35]]
    },
    {
      title: 'Abuja Startup Demo Night', category: 'Technology', city: 'Abuja', venue: 'Civic Innovation Hub',
      startsAt: '2027-02-18T16:00:00.000Z',
      description: 'Watch early-stage teams present products, meet potential collaborators and exchange ideas with the local startup community.',
      tiers: [['General', 500000, 220], ['Investor & Founder', 1800000, 60], ['Showcase Partner', 3500000, 20]]
    },
    {
      title: 'Benin City Street Art Walk', category: 'Arts & Culture', city: 'Benin City', venue: 'Ring Road Cultural District',
      startsAt: '2027-02-20T11:00:00.000Z',
      description: 'A guided creative walk celebrating murals, public art, local history and the next generation of Edo creatives.',
      tiers: [['Walk Pass', 250000, 120], ['Walk + Art Workshop', 550000, 55]]
    },
    {
      title: 'Lagos Design & Fashion Forum', category: 'Fashion', city: 'Lagos', venue: 'The Jewel Aeida, Lekki',
      startsAt: '2027-02-25T10:00:00.000Z',
      description: 'Designers, stylists and fashion entrepreneurs discuss craft, responsible production, branding and the business of style.',
      tiers: [['Student', 800000, 100], ['General', 1600000, 180], ['Industry Pass', 3200000, 45]]
    },
    {
      title: 'Jos Plateau Outdoor Adventure Day', category: 'Sports & Outdoors', city: 'Jos', venue: 'Rayfield Resort',
      startsAt: '2027-02-27T08:00:00.000Z',
      description: 'A community day for outdoor enthusiasts with guided walks, team challenges and a relaxed picnic on the Plateau.',
      tiers: [['Participant', 400000, 160], ['Team of Four', 1400000, 35], ['Supporter', 250000, 80]]
    },
    {
      title: 'Uyo Gospel & Praise Encounter', category: 'Music', city: 'Uyo', venue: 'Ibom Hall',
      startsAt: '2027-03-04T16:00:00.000Z',
      description: 'An uplifting evening of choir performances, contemporary gospel music and shared celebration.',
      tiers: [['General', 300000, 400], ['Reserved', 700000, 140], ['Premium', 1300000, 40]]
    },
    {
      title: 'Abeokuta Makers & Farmers Market', category: 'Food & Drink', city: 'Abeokuta', venue: 'June 12 Cultural Centre',
      startsAt: '2027-03-06T09:00:00.000Z',
      description: 'Shop fresh produce, handmade goods and locally made food while meeting the small businesses behind them.',
      tiers: [['Market Entry', 150000, 500], ['Tasting Trail', 450000, 120], ['Family Bundle', 500000, 100]]
    },
    {
      title: 'Nigerian Student Career Connect', category: 'Education', city: 'Lagos', venue: 'University of Lagos, J.F. Ade Ajayi Auditorium',
      startsAt: '2027-03-10T09:00:00.000Z',
      description: 'A career development event connecting students and recent graduates with mentors, employers and practical learning sessions.',
      tiers: [['Student', 200000, 450], ['Graduate', 500000, 120], ['Career Clinic', 900000, 50]]
    },
    {
      title: 'Theatre Under the Stars', category: 'Theatre', city: 'Lagos', venue: 'Freedom Park, Lagos Island',
      startsAt: '2027-03-13T17:30:00.000Z',
      description: 'An outdoor theatre evening featuring contemporary Nigerian stories, live performance and post-show conversation.',
      tiers: [['Lawn', 400000, 180], ['Reserved Seat', 750000, 100], ['Patron Seat', 1400000, 25]]
    },
    {
      title: 'Port Harcourt Business Breakfast', category: 'Business', city: 'Port Harcourt', venue: 'Hotel Presidential',
      startsAt: '2027-03-17T08:00:00.000Z',
      description: 'A focused morning for entrepreneurs and professionals to share practical lessons, build relationships and explore partnerships.',
      tiers: [['Standard', 1500000, 100], ['Business Plus', 2500000, 55], ['Table of Five', 6500000, 15]]
    },
    {
      title: 'Lagos Family Fun & Games Day', category: 'Family', city: 'Lagos', venue: 'Eko Atlantic City Event Lawn',
      startsAt: '2027-03-20T10:00:00.000Z',
      description: 'A relaxed family outing with games, creative activities, food stalls and entertainment for different age groups.',
      tiers: [['Adult', 350000, 300], ['Child', 200000, 260], ['Family Pack', 900000, 100]]
    },
    {
      title: 'Enugu Digital Skills Bootcamp', category: 'Technology', city: 'Enugu', venue: 'University of Nigeria, Enugu Campus',
      startsAt: '2027-03-23T09:00:00.000Z',
      description: 'Hands-on introductory sessions in web development, product thinking and digital career readiness for learners.',
      tiers: [['Learner', 500000, 180], ['Workshop Plus', 1000000, 80], ['Mentor Circle', 1800000, 25]]
    },
    {
      title: 'Lagos Spoken Word & Poetry Night', category: 'Arts & Culture', city: 'Lagos', venue: 'Terra Kulture, Victoria Island',
      startsAt: '2027-03-25T18:00:00.000Z',
      description: 'An intimate evening of poetry, spoken word, storytelling and new voices from Nigeria’s creative scene.',
      tiers: [['General', 300000, 140], ['Front Row', 600000, 50], ['Artist Circle', 1000000, 20]]
    },
    {
      title: 'Abuja 5-a-Side Community Cup', category: 'Sports', city: 'Abuja', venue: 'Area 3 Sports Complex',
      startsAt: '2027-03-27T08:00:00.000Z',
      description: 'A friendly football tournament bringing neighbourhood teams together for a day of sport and community spirit.',
      tiers: [['Spectator', 200000, 500], ['Team Registration', 1500000, 24], ['VIP Spectator', 700000, 60]]
    },
    {
      title: 'Ibadan Small Business Showcase', category: 'Business', city: 'Ibadan', venue: 'The International Conference Centre, Ibadan',
      startsAt: '2027-03-30T10:00:00.000Z',
      description: 'Discover local products and services, hear founder stories and connect with small businesses from across Oyo State.',
      tiers: [['Visitor', 250000, 300], ['Business Owner', 800000, 100], ['Exhibitor', 2500000, 35]]
    },
    {
      title: 'Lagos Sunset Boat Social', category: 'Social', city: 'Lagos', venue: 'Five Cowries Terminal, Falomo',
      startsAt: '2027-04-03T15:30:00.000Z',
      description: 'A relaxed waterfront social with music, conversation and views of the Lagos lagoon. Boarding closes before departure.',
      tiers: [['Standard Deck', 1800000, 90], ['Premium Deck', 2800000, 45], ['Group of Four', 6500000, 18]]
    }
  ];

  for (const item of events) {
    const event = await eventService.createEvent(DEMO_ORGANIZER_ID, {
      title: item.title,
      category: item.category,
      description: item.description,
      city: item.city,
      venue: item.venue,
      startsAt: item.startsAt
    });

    for (const [name, priceCents, capacity] of item.tiers) {
      await eventService.addTicketTier(DEMO_ORGANIZER_ID, event.id, {
        name,
        priceCents,
        capacity
      });
    }

    await eventService.publishEvent(DEMO_ORGANIZER_ID, event.id);
  }

  return { seeded: true, count: events.length };
}
