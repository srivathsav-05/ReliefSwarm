import type { FloodShape } from '../types/domain';

// 5 saved flood polygons for Vijayawada (used by Phase 2 prefetch and Offline Inject Flood).
// At least 2 cover Budameru crossings where route alternatives are most constrained.
export const SAVED_FLOOD_SHAPES: FloodShape[] = [
  {
    id: 'flood_budameru_singhnagar',
    name: 'Budameru Singh Nagar Crossing',
    description: 'Primary Budameru breach crossing south of Ajit Singh Nagar',
    coversBudameru: true,
    polygon: [
      [80.6380, 16.5335],
      [80.6515, 16.5335],
      [80.6515, 16.5400],
      [80.6380, 16.5400],
      [80.6380, 16.5335],
    ],
  },
  {
    id: 'flood_budameru_gunadala_nunna',
    name: 'Budameru Gunadala-Nunna Crossing',
    description: 'Eastern Budameru culvert linking Gunadala and Nunna road',
    coversBudameru: true,
    polygon: [
      [80.6650, 16.5380],
      [80.6790, 16.5380],
      [80.6790, 16.5455],
      [80.6650, 16.5455],
      [80.6650, 16.5380],
    ],
  },
  {
    id: 'flood_krishna_bhavanipuram',
    name: 'Krishna Barrage Bhavanipuram Approach',
    description: 'Bhavanipuram-GGH arterial corridor north of Krishna Barrage',
    coversBudameru: false,
    polygon: [
      [80.6170, 16.5135],
      [80.6300, 16.5135],
      [80.6300, 16.5215],
      [80.6170, 16.5215],
      [80.6170, 16.5135],
    ],
  },
  {
    id: 'flood_benz_underpass',
    name: 'Benz Circle Underpass Waterlogging',
    description: 'Stormwater pooling across NH-16 junction near Benz Circle',
    coversBudameru: false,
    polygon: [
      [80.6515, 16.4970],
      [80.6615, 16.4970],
      [80.6615, 16.5030],
      [80.6515, 16.5030],
      [80.6515, 16.4970],
    ],
  },
  {
    id: 'flood_jakkapudi_link',
    name: 'Jakkapudi-Gollapudi Link Road',
    description: 'Overflowing drain along western inner ring approach',
    coversBudameru: false,
    polygon: [
      [80.5980, 16.5415],
      [80.6120, 16.5415],
      [80.6120, 16.5495],
      [80.5980, 16.5495],
      [80.5980, 16.5415],
    ],
  },
];
