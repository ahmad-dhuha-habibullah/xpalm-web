export const PHYSIOLOGICAL_MODULES = [
  'Canopy & Phyllochron',
  'Light & Photosynthesis',
  'Rootzone Hydrology',
  'Biomass & Bunch Allocation',
  'Site & Phenology',
  'Respiration & Carbon Demand'
];

export const PARAM_CATALOG = {
  'phyllochron.age_palm_maturity': {
    label: 'Palm Maturity Age',
    unit: '°Cd',
    min: 1000,
    max: 6000,
    step: 50,
    module: 'Canopy & Phyllochron',
    sensitivity: 'High - governs transition from juvenile to mature frond production rate.',
    desc: 'Thermal time at which frond production rate stabilizes at the mature level.'
  },
  'phyllochron.threshold_ftsw_stress': {
    label: 'Phyllochron FTSW Stress Threshold',
    unit: '0-1',
    min: 0.05,
    max: 0.8,
    step: 0.01,
    module: 'Canopy & Phyllochron',
    sensitivity: 'Medium - slows frond appearance under soil water deficit.',
    desc: 'Fraction of transpirable soil water below which leaf appearance slows.'
  },
  'phyllochron.production_speed_initial': {
    label: 'Initial Frond Production Rate',
    unit: 'leaf °Cd⁻¹',
    min: 0.002,
    max: 0.03,
    step: 0.0005,
    module: 'Canopy & Phyllochron',
    sensitivity: 'Medium - controls early canopy expansion.',
    desc: 'Rate of new phytomer emergence per degree-day in young palms.'
  },
  'phyllochron.production_speed_mature': {
    label: 'Mature Frond Production Rate',
    unit: 'leaf °Cd⁻¹',
    min: 0.002,
    max: 0.02,
    step: 0.0002,
    module: 'Canopy & Phyllochron',
    sensitivity: 'High - determines annual frond & bunch number.',
    desc: 'Steady-state rate of phytomer emergence in mature palms.'
  },
  'dimensions.leaf.leaf_area_first_leaf': {
    label: 'First Leaf Area',
    unit: 'm²',
    min: 0.005,
    max: 0.5,
    step: 0.005,
    module: 'Canopy & Phyllochron',
    sensitivity: 'Low - initial seedling leaf area.',
    desc: 'Potential blade area of the first emitted frond.'
  },
  'dimensions.leaf.leaf_area_mature_leaf': {
    label: 'Mature Frond Area',
    unit: 'm²',
    min: 4.0,
    max: 18.0,
    step: 0.2,
    module: 'Canopy & Phyllochron',
    sensitivity: 'Very High - directly scales canopy LAI and light interception.',
    desc: 'Potential leaf area of a fully expanded mature frond.'
  },
  'dimensions.leaf.age_first_mature_leaf': {
    label: 'Age of First Mature Frond',
    unit: '°Cd',
    min: 1000,
    max: 6000,
    step: 50,
    module: 'Canopy & Phyllochron',
    sensitivity: 'Medium - controls how fast frond size ramps up.',
    desc: 'Thermal time when fronds reach potential mature leaf area.'
  },
  'dimensions.leaf.inflexion_index': {
    label: 'Leaf Expansion Inflexion',
    unit: '°Cd',
    min: 100,
    max: 800,
    step: 5,
    module: 'Canopy & Phyllochron',
    sensitivity: 'Low - sigmoid midpoint of individual frond expansion.',
    desc: 'Thermal time at 50% of individual leaf area expansion.'
  },
  'dimensions.leaf.slope': {
    label: 'Leaf Expansion Slope',
    unit: '°Cd',
    min: 20,
    max: 300,
    step: 5,
    module: 'Canopy & Phyllochron',
    sensitivity: 'Low - steepness of individual leaf expansion.',
    desc: 'Logistic slope parameter for individual frond expansion.'
  },
  'mass_and_dimensions.leaf.lma_min': {
    label: 'Minimum Leaf Mass per Area',
    unit: 'g m⁻²',
    min: 40,
    max: 150,
    step: 2,
    module: 'Canopy & Phyllochron',
    sensitivity: 'Medium - affects carbon cost per m² of new frond.',
    desc: 'Minimum specific leaf mass of leaflets.'
  },
  'mass_and_dimensions.leaf.lma_max': {
    label: 'Maximum Leaf Mass per Area',
    unit: 'g m⁻²',
    min: 100,
    max: 320,
    step: 5,
    module: 'Canopy & Phyllochron',
    sensitivity: 'Medium - upper bound of leaflet mass per unit area.',
    desc: 'Maximum specific leaf mass of sunlit mature leaflets.'
  },
  'management.rank_leaf_pruning': {
    label: 'Leaf Pruning Rank',
    unit: 'rank',
    min: 24,
    max: 65,
    step: 1,
    module: 'Canopy & Phyllochron',
    sensitivity: 'High - controls standing green fronds and canopy LAI.',
    desc: 'Frond rank at which older leaves are pruned during harvest.'
  },
  'radiation.k': {
    label: 'Beer-Lambert Extinction (k)',
    unit: '-',
    min: 0.25,
    max: 0.85,
    step: 0.01,
    module: 'Light & Photosynthesis',
    sensitivity: 'Very High - governs fraction of PAR intercepted per unit LAI.',
    desc: 'Light extinction coefficient in Beer-Lambert canopy interception law.'
  },
  'radiation.RUE': {
    label: 'Radiation Use Efficiency (RUE)',
    unit: 'g MJ⁻¹',
    min: 1.5,
    max: 7.5,
    step: 0.1,
    module: 'Light & Photosynthesis',
    sensitivity: 'Very High - primary driver of daily gross assimilate supply.',
    desc: 'Potential dry biomass produced per MJ of intercepted PAR.'
  },
  'radiation.threshold_ftsw': {
    label: 'RUE FTSW Stress Threshold',
    unit: '0-1',
    min: 0.05,
    max: 0.8,
    step: 0.01,
    module: 'Light & Photosynthesis',
    sensitivity: 'High - triggers stomatal closure and RUE decline during drought.',
    desc: 'Fraction of transpirable soil water below which RUE is reduced.'
  },
  'water.field_capacity': {
    label: 'Soil Field Capacity',
    unit: 'm³ m⁻³',
    min: 0.1,
    max: 0.55,
    step: 0.01,
    module: 'Rootzone Hydrology',
    sensitivity: 'High - sets total transpirable soil water capacity.',
    desc: 'Volumetric soil water content at field capacity.'
  },
  'water.wilting_point_1': {
    label: 'Topsoil Wilting Point (L1)',
    unit: 'm³ m⁻³',
    min: 0.01,
    max: 0.35,
    step: 0.005,
    module: 'Rootzone Hydrology',
    sensitivity: 'Medium - lower limit of available water in surface layer.',
    desc: 'Permanent wilting point in soil layer 1.'
  },
  'water.wilting_point_2': {
    label: 'Subsoil Wilting Point (L2)',
    unit: 'm³ m⁻³',
    min: 0.01,
    max: 0.35,
    step: 0.005,
    module: 'Rootzone Hydrology',
    sensitivity: 'Medium - lower limit of available water in deep rootzone.',
    desc: 'Permanent wilting point in soil layer 2.'
  },
  'water.initial_water_content': {
    label: 'Initial Soil Water Content',
    unit: 'm³ m⁻³',
    min: 0.05,
    max: 0.5,
    step: 0.01,
    module: 'Rootzone Hydrology',
    sensitivity: 'Low-Medium - sets initial hydrological state.',
    desc: 'Volumetric water content at simulation start.'
  },
  'water.thickness_1': {
    label: 'Surface Layer Thickness',
    unit: 'mm',
    min: 50,
    max: 600,
    step: 10,
    module: 'Rootzone Hydrology',
    sensitivity: 'Medium - controls soil evaporation reservoir.',
    desc: 'Depth of topsoil evaporation layer.'
  },
  'water.thickness_2': {
    label: 'Subsoil Layer Thickness',
    unit: 'mm',
    min: 500,
    max: 4000,
    step: 50,
    module: 'Rootzone Hydrology',
    sensitivity: 'High - governs drought buffering capacity.',
    desc: 'Depth of deep rootzone reservoir.'
  },
  'water.Kc': {
    label: 'Crop Coefficient (Kc)',
    unit: '-',
    min: 0.5,
    max: 1.4,
    step: 0.02,
    module: 'Rootzone Hydrology',
    sensitivity: 'High - scales potential evapotranspiration demand.',
    desc: 'FAO-56 crop coefficient for oil palm canopy transpiration.'
  },
  'water.evaporation_threshold': {
    label: 'Evaporation Threshold',
    unit: '0-1',
    min: 0.1,
    max: 0.9,
    step: 0.02,
    module: 'Rootzone Hydrology',
    sensitivity: 'Low - controls bare-soil evaporation decline.',
    desc: 'Relative soil water threshold for soil evaporation.'
  },
  'water.transpiration_threshold': {
    label: 'Transpiration FTSW Threshold',
    unit: '0-1',
    min: 0.1,
    max: 0.9,
    step: 0.02,
    module: 'Rootzone Hydrology',
    sensitivity: 'High - governs water stress onset on transpiration.',
    desc: 'FTSW threshold below which actual transpiration drops below potential.'
  },
  'water.ini_root_depth': {
    label: 'Initial Root Depth',
    unit: 'mm',
    min: 20,
    max: 500,
    step: 10,
    module: 'Rootzone Hydrology',
    sensitivity: 'Low - initial rooting depth at planting.',
    desc: 'Starting effective rooting depth.'
  },
  'reproduction.sex_ratio.sex_ratio_ref': {
    label: 'Reference Sex Ratio',
    unit: '0-1',
    min: 0.2,
    max: 0.95,
    step: 0.01,
    module: 'Biomass & Bunch Allocation',
    sensitivity: 'Very High - directly governs female inflorescence fraction.',
    desc: 'Baseline proportion of female inflorescences under unstressed conditions.'
  },
  'reproduction.sex_ratio.sex_ratio_min': {
    label: 'Minimum Sex Ratio',
    unit: '0-1',
    min: 0.05,
    max: 0.6,
    step: 0.01,
    module: 'Biomass & Bunch Allocation',
    sensitivity: 'High - floor of female sex ratio under severe carbon/water stress.',
    desc: 'Lower limit of female inflorescence ratio under stress.'
  },
  'reproduction.abortion.abortion_rate_ref': {
    label: 'Reference Abortion Rate',
    unit: '0-1',
    min: 0.0,
    max: 0.6,
    step: 0.01,
    module: 'Biomass & Bunch Allocation',
    sensitivity: 'High - baseline inflorescence loss before anthesis.',
    desc: 'Baseline abortion probability under non-limiting assimilate supply.'
  },
  'reproduction.abortion.abortion_rate_max': {
    label: 'Maximum Abortion Rate',
    unit: '0-1',
    min: 0.2,
    max: 1.0,
    step: 0.01,
    module: 'Biomass & Bunch Allocation',
    sensitivity: 'High - peak abortion rate during severe assimilate deficit.',
    desc: 'Maximum inflorescence abortion rate under trophic stress.'
  },
  'reproduction.yield_formation.potential_fruit_number_at_maturity': {
    label: 'Potential Fruits per Bunch',
    unit: 'fruits',
    min: 600,
    max: 3500,
    step: 50,
    module: 'Biomass & Bunch Allocation',
    sensitivity: 'Very High - sets sink strength and potential bunch weight.',
    desc: 'Maximum number of fertile fruits per mature female bunch.'
  },
  'reproduction.yield_formation.potential_fruit_weight_at_maturity': {
    label: 'Potential Fruit Weight',
    unit: 'g',
    min: 3.0,
    max: 14.0,
    step: 0.1,
    module: 'Biomass & Bunch Allocation',
    sensitivity: 'Very High - scales individual fruit sink demand.',
    desc: 'Potential dry weight of a single mature fruit.'
  },
  'reproduction.yield_formation.oil_content': {
    label: 'Mesocarp Oil Content',
    unit: 'g g⁻¹',
    min: 0.1,
    max: 0.45,
    step: 0.01,
    module: 'Biomass & Bunch Allocation',
    sensitivity: 'High - governs oil synthesis respiration cost and OER.',
    desc: 'Target oil fraction of fruit dry matter at harvest.'
  },
  'reproduction.yield_formation.stalk_max_biomass': {
    label: 'Bunch Stalk Max Biomass',
    unit: 'g',
    min: 500,
    max: 4500,
    step: 50,
    module: 'Biomass & Bunch Allocation',
    sensitivity: 'Medium - structural stalk sink per bunch.',
    desc: 'Maximum dry biomass of the bunch peduncle/stalk.'
  },
  'reserves.nsc_max': {
    label: 'Max Non-Structural Reserves',
    unit: 'g g⁻¹',
    min: 0.05,
    max: 0.6,
    step: 0.01,
    module: 'Biomass & Bunch Allocation',
    sensitivity: 'Medium - buffers assimilate deficits between seasons.',
    desc: 'Maximum fraction of trunk/stem biomass stored as NSC reserves.'
  },
  'plot.latitude': {
    label: 'Site Latitude',
    unit: '°',
    min: -25.0,
    max: 25.0,
    step: 0.01,
    module: 'Site & Phenology',
    sensitivity: 'Medium - determines daylength & extraterrestrial radiation.',
    desc: 'Geographic latitude of the plantation block (decimal degrees).'
  },
  'plot.altitude': {
    label: 'Site Altitude',
    unit: 'm a.s.l.',
    min: 0,
    max: 1500,
    step: 5,
    module: 'Site & Phenology',
    sensitivity: 'Low - adjusts atmospheric pressure in psychrometric calculations.',
    desc: 'Elevation above sea level (meters).'
  },
  'plot.scene_area': {
    label: 'Ground Area per Palm',
    unit: 'm²',
    min: 45,
    max: 120,
    step: 0.5,
    module: 'Site & Phenology',
    sensitivity: 'Very High - equals 10,000 / planting_density; scales LAI.',
    desc: 'Scene ground area allocated to a single palm (10,000 / palms·ha⁻¹).'
  },
  'phenology.inflorescence.TT_flowering': {
    label: 'Thermal Time to Flowering',
    unit: '°Cd',
    min: 6000,
    max: 15000,
    step: 100,
    module: 'Site & Phenology',
    sensitivity: 'High - controls lag between leaf initiation and anthesis.',
    desc: 'Cumulative degree-days from phytomer initiation to anthesis.'
  },
  'phenology.Female.duration_bunch_development': {
    label: 'Bunch Development Duration',
    unit: '°Cd',
    min: 600,
    max: 2200,
    step: 25,
    module: 'Site & Phenology',
    sensitivity: 'High - determines anthesis-to-harvest lag (~5-6 months).',
    desc: 'Thermal time from female anthesis to ripe bunch harvest.'
  },
  'carbon_demand.Female.respiration_cost_oleosynthesis': {
    label: 'Oleosynthesis Growth Cost',
    unit: 'g CH₂O g⁻¹',
    min: 1.5,
    max: 4.5,
    step: 0.05,
    module: 'Respiration & Carbon Demand',
    sensitivity: 'Medium - reflects high energetic cost of lipid synthesis.',
    desc: 'Glucose equivalent required per gram of oil synthesized.'
  }
};

export function inferParamMeta(dotPath, currentVal) {
  if (PARAM_CATALOG[dotPath]) return PARAM_CATALOG[dotPath];
  const shortKey = dotPath.split('.').slice(-1)[0];
  const topGroup = dotPath.split('.')[0];
  let mod = 'Biomass & Bunch Allocation';
  if (topGroup === 'phyllochron' || dotPath.includes('leaf')) mod = 'Canopy & Phyllochron';
  else if (topGroup === 'radiation') mod = 'Light & Photosynthesis';
  else if (topGroup === 'water') mod = 'Rootzone Hydrology';
  else if (topGroup === 'plot' || topGroup === 'phenology') mod = 'Site & Phenology';
  else if (topGroup === 'respiration' || topGroup === 'carbon_demand') mod = 'Respiration & Carbon Demand';

  const v = typeof currentVal === 'number' && Number.isFinite(currentVal) ? currentVal : 1;
  const min = v === 0 ? 0 : v > 0 ? Number((v * 0.2).toPrecision(3)) : Number((v * 2).toPrecision(3));
  const max = v === 0 ? 10 : v > 0 ? Number((v * 2.5).toPrecision(3)) : Number((Math.abs(v) * 0.5).toPrecision(3));
  const step = Math.abs(max - min) / 100 || 0.01;
  const label = shortKey.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

  return {
    label,
    unit: '-',
    min,
    max,
    step: Number(step.toPrecision(2)),
    module: mod,
    sensitivity: 'Standard model parameter.',
    desc: `XPalm configuration parameter (${dotPath}).`
  };
}

export const OUTPUT_VARIABLES_REFERENCE = [
  { scale: 'Scene', variable: 'lai', unit: 'm² m⁻²', desc: 'Canopy Leaf Area Index across the palm scene area.' },
  { scale: 'Scene', variable: 'aPPFD', unit: 'MJ m⁻² d⁻¹', desc: 'Daily absorbed Photosynthetically Active Radiation at scene scale.' },
  { scale: 'Soil', variable: 'ftsw', unit: '0-1', desc: 'Fraction of Transpirable Soil Water in the active rootzone.' },
  { scale: 'Soil', variable: 'transpiration', unit: 'mm d⁻¹', desc: 'Actual daily palm canopy transpiration.' },
  { scale: 'Soil', variable: 'evaporation', unit: 'mm d⁻¹', desc: 'Daily bare-soil surface evaporation.' },
  { scale: 'Soil', variable: 'drainage', unit: 'mm d⁻¹', desc: 'Deep percolation below rootzone layer 2.' },
  { scale: 'Plant', variable: 'aPPFD', unit: 'MJ palm⁻¹ d⁻¹', desc: 'Daily PAR absorbed per individual palm.' },
  { scale: 'Plant', variable: 'biomass_bunch_harvested', unit: 'kg palm⁻¹', desc: 'Cumulative harvested bunch dry biomass per palm.' },
  { scale: 'Plant', variable: 'biomass_bunch_harvested_fresh', unit: 'kg palm⁻¹', desc: 'Cumulative fresh fruit bunch (FFB) yield per palm.' },
  { scale: 'Plant', variable: 'leaf_area', unit: 'm² palm⁻¹', desc: 'Total green leaf area per palm.' },
  { scale: 'Plant', variable: 'carbon_assimilation', unit: 'g C palm⁻¹ d⁻¹', desc: 'Daily gross carbon assimilation.' },
  { scale: 'Plant', variable: 'respiration_maintenance', unit: 'g C palm⁻¹ d⁻¹', desc: 'Total daily maintenance respiration across organs.' },
  { scale: 'Plant', variable: 'nsc_reserves', unit: 'g palm⁻¹', desc: 'Non-structural carbohydrate reserve pool.' },
  { scale: 'Leaf', variable: 'leaf_area', unit: 'm²', desc: 'Individual frond blade area at phytomer scale.' },
  { scale: 'Leaf', variable: 'biomass', unit: 'g', desc: 'Dry biomass of individual frond.' },
  { scale: 'Internode', variable: 'height', unit: 'm', desc: 'Individual internode vertical length.' },
  { scale: 'Internode', variable: 'radius', unit: 'm', desc: 'Individual stem internode radius.' },
  { scale: 'Phytomer', variable: 'rank', unit: '-', desc: 'Topological frond rank from apex (1 = spear).' },
  { scale: 'Male', variable: 'biomass', unit: 'g', desc: 'Male inflorescence dry biomass.' },
  { scale: 'Female', variable: 'biomass', unit: 'g', desc: 'Female bunch dry biomass during development.' },
  { scale: 'Female', variable: 'oil_biomass', unit: 'g', desc: 'Synthesized mesocarp oil dry mass per bunch.' }
];
