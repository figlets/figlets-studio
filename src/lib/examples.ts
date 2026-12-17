// Starting points shown on the landing page, for trying Figlets Studio on varied data: whole dandisets,
// single sessions and single objects inside NWB files, across species, techniques and formats. Each pins a
// dandiset version, so it keeps working, and carries a suggested focus for the agent's first design.
//
// To add one: append an entry. For a file or an object, take the asset id and path from the dandiset's file
// listing (DANDI API, or the New dashboard dialog), and the object path from the file's structure.

import type { Subject } from "./subject";

export type Example = {
  id: string;
  title: string;
  /** One or two sentences: what it is, why it is interesting to try. */
  blurb: string;
  /** Short tags: species, technique, format, size. */
  tags: string[];
  subject: Subject;
  /** The suggested focus, passed to the agent's first design (the user can edit it). */
  guidance: string;
};

const file = (dandisetId: string, version: string, dandisetName: string, assetId: string, path: string, objectPath = ""): Subject => ({
  kind: "nwb-file",
  dandisetId,
  version,
  dandisetName,
  assetId,
  path,
  objectPath,
});

// ---- files used by several examples ----
const MC_MAZE = ["000140", "0.220113.0408", "MC_Maze_Small", "7821971e-c6a4-4568-8773-1bfa205c13f8", "sub-Jenkins/sub-Jenkins_ses-small_desc-train_behavior+ecephys.nwb"] as const;
const RULE_SESSION = ["000232", "0.240510.2038", "Rule-based modulation of a sensorimotor transformation across cortical areas", "ff078cf7-71b6-47c4-9018-053099317b15", "sub-EF0148/sub-EF0148_ses-20190301T143102_behavior+ecephys.nwb"] as const;
const CA1_IMAGING = ["002030", "0.261016.1321", "One-photon calcium imaging of dorsal CA1 with synchronized behaviour", "5c977253-6f53-443c-92c1-f1a75201a8dc", "sub-F40/sub-F40_ses-FOF-F40-2D_behavior+ophys.nwb"] as const;
const AUDITORY = ["000986", "0.261020.0031", "Auditory cortex Neuropixels recordings and pupil diameter traces", "a7c6cce3-442a-4dc4-aa86-300558ae1909", "sub-LA11/sub-LA11_ses-3_behavior.nwb"] as const;
const SPACE_FLIGHT = ["001754", "0.260728.1352", "Three-dimensional spatial selectivity of hippocampal neurons during space flight", "84a90fe6-90f3-4dc0-887c-51faa95a4ee3", "sub-Rat1/sub-Rat1_ses-19980420T095700_behavior+ecephys.nwb"] as const;
const ZEBRAFISH = ["000485", "0.241014.2127", "Thermal Plaid Experiments", "52fe7af8-1258-4ac1-9947-f587bd26318e", "sub-Plaid-warm-02-nachet/sub-Plaid-warm-02-nachet_ses-20230214T095800_behavior.nwb"] as const;
const SUMMER = ["001616", "0.260702.0824", "SUMMER: human single-neuron activity during an 83-minute movie", "f6c901eb-401f-4452-9eef-6662c99c14a6", "sub-2/sub-2_ses-sub2_ecephys.nwb"] as const;
const AJILE = ["000055", "0.261123.1703", "AJILE12: long-term naturalistic human intracranial recordings and pose", "945b375c-35b9-430d-bbe6-9c4019f391d7", "sub-08/sub-08_ses-5_behavior+ecephys.nwb"] as const;

export const EXAMPLES: Example[] = [
  // ---- whole dandisets ----
  {
    id: "rule-switching",
    title: "Rule switching in mouse sensorimotor cortex",
    blurb: "179 sessions from 18 mice switching between a touch rule and a light rule, with single units in S1, S2 and motor areas.",
    tags: ["mouse", "ephys", "behaviour", "179 sessions"],
    subject: { kind: "dandiset", dandisetId: "000232", version: "0.240510.2038", name: "Rule-based modulation of a sensorimotor transformation across cortical areas" },
    guidance: "Bake a survey of every session (trials, units, rule blocks, performance) and show how performance and recordings are spread across mice and days.",
  },
  {
    id: "brainstem-mri",
    title: "MRI of a human brainstem",
    blurb: "One 50 µm ex vivo T2-weighted volume, shared as NIfTI and as OME-Zarr (NGFF 0.6, sharded Zarr v3), in a BIDS layout.",
    tags: ["human", "MRI", "OME-Zarr", "BIDS"],
    subject: { kind: "dandiset", dandisetId: "000243", version: "draft", name: "MRI of human ex vivo brainstem" },
    guidance: "Show the volume in orthogonal slices (it is RAS: superior and anterior up), the acquisition parameters and the BIDS documentation.",
  },
  {
    id: "lightsheet-human",
    title: "Light-sheet imaging of the human brain",
    blurb: "4,245 OME-Zarr image chunks (377 TB) of human brain slabs with several stains: a stress test for listing and imaging.",
    tags: ["human", "light-sheet", "OME-Zarr", "8,609 files"],
    subject: { kind: "dandiset", dandisetId: "000108", version: "draft", name: "Light sheet imaging of the human brain" },
    guidance: "Summarise subjects, samples, stains and chunks from the file names, show a small thumbnail gallery, and let a chunk open in the slice viewer.",
  },
  {
    id: "ibl-brain-wide-map",
    title: "IBL Brain Wide Map",
    blurb: "The International Brain Laboratory's Neuropixels recordings across the mouse brain, with behaviour videos: 2,048 files, 50 TB.",
    tags: ["mouse", "Neuropixels", "video", "50 TB"],
    subject: { kind: "dandiset", dandisetId: "000409", version: "0.260309.1324", name: "IBL - Brain Wide Map" },
    guidance: "An overview of subjects, sessions and data types (NWB files and videos); keep the first load light, and let videos play on their pages.",
  },
  {
    id: "summer-movie",
    title: "Human single neurons during a movie",
    blurb: "SUMMER: 2,286 neurons recorded in 29 patients while they watched an 83-minute film, with annotated movie features.",
    tags: ["human", "single units", "movie", "29 sessions"],
    subject: { kind: "dandiset", dandisetId: "001616", version: "0.260702.0824", name: "SUMMER: human single-neuron activity during an 83-minute movie" },
    guidance: "Bake units per brain region and per participant; show the regions sampled and the movie's annotated features.",
  },
  {
    id: "ajile12",
    title: "Naturalistic human ECoG with pose",
    blurb: "AJILE12: days-long intracranial recordings from 12 people going about their hospital stay, with pose tracking and reach events.",
    tags: ["human", "ECoG", "pose", "846 GB"],
    subject: { kind: "dandiset", dandisetId: "000055", version: "0.261123.1703", name: "AJILE12: long-term naturalistic human intracranial recordings and pose" },
    guidance: "Sessions and recording hours per participant, electrode coverage, and the behavioural labels; bake anything that needs many files.",
  },

  // ---- one session ----
  {
    id: "maze-reaching",
    title: "A monkey reaching through a maze",
    blurb: "MC_Maze_Small: 100 delayed reaches around barriers, with motor-cortex units and hand, cursor and eye position. Small (29 MB).",
    tags: ["macaque", "M1/PMd", "reaching", "29 MB"],
    subject: file(...MC_MAZE),
    guidance: "Hand trajectories per maze condition coloured by target, and units' rates aligned to movement onset.",
  },
  {
    id: "rule-session",
    title: "One rule-switching session",
    blurb: "A mouse switching between touch and light rules: trials, licks and single units on one timeline.",
    tags: ["mouse", "ephys", "trials", "357 MB"],
    subject: file(...RULE_SESSION),
    guidance: "A timeline of trials, licks and rule blocks on one clock, and units' responses split by rule.",
  },
  {
    id: "ca1-open-field",
    title: "Hippocampal calcium imaging in an open field",
    blurb: "One-photon calcium imaging of mouse CA1 with tracked position and behavioural states (freezing, rearing, running).",
    tags: ["mouse", "calcium imaging", "behaviour", "53 MB"],
    subject: file(...CA1_IMAGING),
    guidance: "The animal's path coloured by speed, the behavioural states over time, and cells' fluorescence alongside them.",
  },
  {
    id: "auditory-pupil",
    title: "Auditory cortex with pupil and running",
    blurb: "Neuropixels units in mouse auditory cortex during tones, with pupil diameter and running speed.",
    tags: ["mouse", "Neuropixels", "pupil", "264 MB"],
    subject: file(...AUDITORY),
    guidance: "Pupil and running over the session with the tone trials, and units' responses by sound frequency.",
  },
  {
    id: "space-flight",
    title: "Rat place cells in space flight",
    blurb: "From the 1998 Neurolab shuttle mission: hippocampal units and spatial rate maps on an 'Escher staircase' and a 'magic carpet'. Tiny (3.6 MB).",
    tags: ["rat", "tetrodes", "place cells", "3.6 MB"],
    subject: file(...SPACE_FLIGHT),
    guidance: "Each unit's spatial rate maps by task and epoch, and the rat's tracked position.",
  },
  {
    id: "zebrafish-plaid",
    title: "Larval zebrafish on a thermal plaid",
    blurb: "A fish navigating a pattern of warm and cool patches: position, heading and tail angle through the experiment's phases.",
    tags: ["zebrafish", "behaviour", "tracking", "35 MB"],
    subject: file(...ZEBRAFISH),
    guidance: "The trajectory in the arena, heading and tail angle over time, split by experiment phase.",
  },

  // ---- one object ----
  {
    id: "maze-trials",
    title: "The trials table of the maze task",
    blurb: "100 reaching trials with mazes, targets, barriers, reaction times and delays: a rich table to explore.",
    tags: ["table", "trials", "macaque"],
    subject: file(...MC_MAZE, "/intervals/trials"),
    guidance: "The table itself, distributions of reaction time and delay, and the maze layouts with their targets and barriers.",
  },
  {
    id: "maze-hand",
    title: "Hand position during reaching",
    blurb: "A SpatialSeries of the monkey's hand over the whole session.",
    tags: ["time series", "SpatialSeries", "macaque"],
    subject: file(...MC_MAZE, "/processing/behavior/hand_pos"),
    guidance: "The hand path in 2-D and x/y over time with zoom; overlay trial starts and movement onsets from the trials table.",
  },
  {
    id: "auditory-units",
    title: "107 auditory-cortex units",
    blurb: "A Units table of spike times; the session's tone trials give it structure.",
    tags: ["Units", "spikes", "mouse"],
    subject: file(...AUDITORY, "/units"),
    guidance: "Firing rates and a raster of all units, and each unit's response to tones by frequency.",
  },
  {
    id: "ca1-fluorescence",
    title: "Calcium traces of CA1 cells",
    blurb: "The Fluorescence of segmented cells in a freely moving mouse.",
    tags: ["Fluorescence", "calcium", "mouse"],
    subject: file(...CA1_IMAGING, "/processing/ophys/Fluorescence"),
    guidance: "Traces of all cells as a heatmap and a few as lines, with the animal's speed beneath on the same time axis.",
  },
  {
    id: "ajile-reaches",
    title: "Naturalistic human reaches",
    blurb: "173 spontaneous arm reaches from a day of hospital life, with magnitude, angle, speed and bimanual features.",
    tags: ["table", "human", "behaviour"],
    subject: file(...AJILE, "/intervals/reaches"),
    guidance: "The reaches over the day, the distributions of their features, and how bimanual and unimanual reaches differ.",
  },
  {
    id: "space-rate-maps",
    title: "Spatial rate maps from space flight",
    blurb: "A table of firing-rate and occupancy maps, one per cell and task.",
    tags: ["table", "rate maps", "rat"],
    subject: file(...SPACE_FLIGHT, "/processing/ecephys/rate_maps"),
    guidance: "The rate maps as images in a grid, grouped by cell and task, with their occupancy maps.",
  },
  {
    id: "movie-annotations",
    title: "Annotated features of a movie",
    blurb: "Indicator functions (feature present or absent) for every labelled feature across an 83-minute film.",
    tags: ["table", "annotations", "human"],
    subject: file(...SUMMER, "/processing/machine_learning/movie_annotations_indicator_functions"),
    guidance: "Each feature's presence over the film as a raster, how often each occurs, and which features co-occur.",
  },
];

export const EXAMPLE_GROUPS: { title: string; sub: string; test: (e: Example) => boolean }[] = [
  { title: "A whole dandiset", sub: "An overview of everything, with a page per file", test: (e) => e.subject.kind === "dandiset" },
  { title: "One session", sub: "A dashboard about one NWB file", test: (e) => e.subject.kind === "nwb-file" && !e.subject.objectPath },
  { title: "One object", sub: "A table, time series or other object inside a file", test: (e) => e.subject.kind === "nwb-file" && !!e.subject.objectPath },
];
