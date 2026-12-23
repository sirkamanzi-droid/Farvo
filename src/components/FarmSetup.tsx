import { useEffect, useState } from 'react';
import { Loader2, Sprout, X } from 'lucide-react';
import { DISTRICTS } from '../data/districts';
import { SUPPORTED_CROP_NAMES } from '../data/supportedCrops';
import { fetchPublishedCrops, fetchPublishedCropVarieties, type CatalogueEntity, type CropCatalogueEntry } from '../data/agriculturalCatalogue';
import type { District, Farm } from '../types';
import type { FarmQuestionnaireInput, FarmCropDetailsInput, FarmLivestockInput } from '../data/farms';
import FarmLocationSelector, { type FarmAdministrativeLocation } from './FarmLocationSelector';

export type FarmSetupResult = {
  latitude: number;
  longitude: number;
  accuracyM: number | null;
  capturedAt: string | null;
  locationSource: 'administrative_area';
  districtUnitId: string;
  subcountyUnitId: string | null;
  parishUnitId: string | null;
  villageUnitId: string | null;
  locationVerificationStatus: 'verified' | 'location_unverified';
  district: District;
  label: string;
  farmerRole: NonNullable<Farm['farmerRole']>;
  crops: string[];
  livestock: FarmLivestockInput[];
  farmSizeAcres: number;
  biggestChallenge: string;
  farmQuestionnaire: FarmQuestionnaireInput;
  cropDetails: FarmCropDetailsInput[];
  locationLabel: string | null;
  village: string | null;
  parish: string | null;
  subcounty: string | null;
  boundary: null;
};

type Props = {
  title?: string;
  presentation?: 'page' | 'sheet';
  onCancel?: () => void;
  initialCrops?: string[];
  initialLabel?: string;
  initialFarmerRole?: NonNullable<Farm['farmerRole']>;
  initialLivestock?: FarmLivestockInput[];
  initialFarmQuestionnaire?: FarmQuestionnaireInput;
  initialCropDetails?: FarmCropDetailsInput[];
  initialFarmSizeAcres?: number | null;
  initialBiggestChallenge?: string | null;
  initialLocation?: {
    latitude: number;
    longitude: number;
    accuracyM: number | null;
    capturedAt: string | null;
    locationSource: 'phone_gps' | 'manual_pin' | 'legacy_district' | 'administrative_area';
    districtUnitId?: string | null;
    subcountyUnitId?: string | null;
    parishUnitId?: string | null;
    villageUnitId?: string | null;
    locationLabel: string | null;
    village: string | null;
    parish: string | null;
    subcounty: string | null;
    district: District;
  };
  onSave: (result: FarmSetupResult) => Promise<void>;
};

const CHALLENGES = [
  ['pests_diseases', 'Pests and crop diseases'],
  ['rainfall_water', 'Unreliable rainfall or lack of water'],
  ['soil_fertility', 'Poor soil fertility'],
  ['weeds', 'Weeds'],
  ['markets_prices', 'Finding markets or getting fair prices'],
  ['inputs', 'Cost or access to seeds and farm inputs'],
  ['labour', 'Labour'],
  ['post_harvest', 'Storage and post-harvest losses'],
  ['other', 'Something else'],
] as const;

export default function FarmSetup({
  title = 'Set up your farm',
  presentation = 'page',
  onCancel,
  initialCrops = [],
  initialLabel = 'My farm',
  initialFarmerRole = 'unknown',
  initialLivestock = [],
  initialFarmQuestionnaire,
  initialCropDetails = [],
  initialFarmSizeAcres,
  initialBiggestChallenge,
  initialLocation,
  onSave,
}: Props) {
  const [stage, setStage] = useState(0);
  const [cropFlowIndex, setCropFlowIndex] = useState(0);
  const [cropQuestionIndex, setCropQuestionIndex] = useState(0);
  const [selectedLocation, setSelectedLocation] = useState<FarmAdministrativeLocation | null>(null);
  const [farmName, setFarmName] = useState(initialLabel);
  const [farmerRole, setFarmerRole] = useState<NonNullable<Farm['farmerRole']>>(initialFarmerRole);
  const [crops, setCrops] = useState<string[]>(initialCrops);
  const [publishedCrops, setPublishedCrops] = useState<CropCatalogueEntry[]>([]);
  const [publishedVarieties, setPublishedVarieties] = useState<CatalogueEntity[]>([]);
  useEffect(() => {
    let cancelled = false;
    void fetchPublishedCrops().then(entries => { if (!cancelled) setPublishedCrops(entries); }).catch(error => console.error('Could not load published crop catalogue:', error));
    return () => { cancelled = true; };
  }, []);
  const [farmSizeAcres, setFarmSizeAcres] = useState(initialFarmSizeAcres ? String(initialFarmSizeAcres) : '');
  const [biggestChallenge, setBiggestChallenge] = useState(initialBiggestChallenge || '');
  const [cropDetails, setCropDetails] = useState<Record<string, FarmCropDetailsInput>>(
    () => Object.fromEntries(initialCropDetails.map(item => [item.cropName, { ...item }]))
  );
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');

  const toggleCrop = (crop: string) => {
    setCrops(current => current.includes(crop) ? current.filter(item => item !== crop) : [...current, crop]);
    setCropDetails(current => current[crop] ? current : ({
      ...current,
      [crop]: { cropName: crop, variety: null, plantingDate: null, areaSharePercent: null, inputSource: null, fertiliserManureApplied: null, growthStage: null },
    }));
  };

  const validateFarmDetails = () => {
    if (!farmSizeAcres.trim() || !Number.isFinite(Number(farmSizeAcres)) || Number(farmSizeAcres) <= 0) {
      setSaveError('Enter the approximate size of this farm in acres.');
      return false;
    }
    if (crops.length === 0) {
      setSaveError('Select at least one crop grown or planned on this farm.');
      return false;
    }
    if (!biggestChallenge) {
      setSaveError('Choose the biggest challenge you face on this farm.');
      return false;
    }
    return true;
  };

  const submit = async () => {
    if (!farmName.trim()) { setSaveError('Enter a name for this farm.'); return; }
    if (!selectedLocation) { setSaveError('Select a district and sub-county to continue.'); return; }
    if (!validateFarmDetails()) return;
    const missingDate = crops.find(crop => !cropDetails[crop]?.plantingDate);
    if (missingDate) {
      setSaveError('Add the planting date, or planned planting date, for ' + missingDate + '.');
      setStage(2);
      setCropFlowIndex(Math.max(0, crops.indexOf(missingDate)));
      setCropQuestionIndex(1);
      return;
    }

    setSaving(true);
    setSaveError('');
    try {
      const knownDistrict = DISTRICTS.find(item => item.name.toLowerCase() === selectedLocation.districtName.toLowerCase());
      const district: District = {
        id: selectedLocation.districtId,
        name: selectedLocation.districtName,
        region: selectedLocation.region,
        latitude: selectedLocation.latitude,
        longitude: selectedLocation.longitude,
        mainCrops: knownDistrict?.mainCrops ?? [],
        description: knownDistrict?.description ?? '',
      };
      const details = crops.map(cropName => ({
        ...(cropDetails[cropName] || { cropName, variety: null, plantingDate: null, areaSharePercent: null, inputSource: null, fertiliserManureApplied: null, growthStage: null }),
        cropName,
        cropId: publishedCrops.find(entry => entry.canonical_name.toLowerCase() === cropName.toLowerCase())?.id ?? cropDetails[cropName]?.cropId ?? null,
        varietyId: cropDetails[cropName]?.varietyId ?? null,
        plantingDate: cropDetails[cropName]?.plantingDate || null,
        growthStage: cropDetails[cropName]?.growthStage || null,
      }));
      await onSave({
        latitude: selectedLocation.latitude,
        longitude: selectedLocation.longitude,
        accuracyM: null,
        capturedAt: null,
        locationSource: 'administrative_area',
        district,
        districtUnitId: selectedLocation.districtId,
        subcountyUnitId: selectedLocation.subcountyId,
        parishUnitId: null,
        villageUnitId: null,
        locationVerificationStatus: selectedLocation.verificationStatus,
        label: farmName.trim().slice(0, 60),
        farmerRole,
        crops,
        livestock: initialLivestock,
        farmSizeAcres: Number(farmSizeAcres),
        biggestChallenge,
        locationLabel: selectedLocation.locationLabel,
        village: selectedLocation.villageName,
        parish: selectedLocation.parishName,
        subcounty: selectedLocation.subcountyName,
        boundary: null,
        farmQuestionnaire: {
          yearsFarmedLand: initialFarmQuestionnaire?.yearsFarmedLand || 'unknown',
          previousSeasonCrops: initialFarmQuestionnaire?.previousSeasonCrops || [],
          seasonBeforePreviousCrops: initialFarmQuestionnaire?.seasonBeforePreviousCrops || [],
          waterPoolsAfterRain: initialFarmQuestionnaire?.waterPoolsAfterRain ?? null,
          waterAccess: initialFarmQuestionnaire?.waterAccess || 'unknown',
          biggestChallenge,
        },
        cropDetails: details,
      });
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Could not save this farm. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const continueToDetails = () => {
    if (!farmName.trim()) { setSaveError('Enter a name for this farm before continuing.'); return; }
    if (!selectedLocation) { setSaveError('Select a district and sub-county before continuing.'); return; }
    setSaveError('');
    setStage(1);
  };

  const cropStageOptions: Record<string, { value: string; label: string }[]> = {
    maize: [{ value: 'establishment', label: 'Seedlings have emerged' }, { value: 'vegetative', label: 'Growing leaves and stems' }, { value: 'flowering', label: 'Tassels and silks are showing' }, { value: 'grain_filling', label: 'Ears and grain are developing' }, { value: 'maturity', label: 'Drying and ready for harvest' }],
    beans: [{ value: 'establishment', label: 'Seedlings have emerged' }, { value: 'vegetative', label: 'Growing leaves and branches' }, { value: 'flowering', label: 'Flowers are showing' }, { value: 'pod_filling', label: 'Pods are forming or filling' }, { value: 'maturity', label: 'Pods are drying or ready to harvest' }],
    coffee: [{ value: 'establishment', label: 'Recently planted young coffee' }, { value: 'vegetative', label: 'Growing leaves and branches' }, { value: 'flowering', label: 'Flowering' }, { value: 'fruit_development', label: 'Green berries are developing' }, { value: 'ripening', label: 'Berries are ripening' }, { value: 'post_harvest', label: 'After the main harvest' }],
    banana: [{ value: 'establishment', label: 'Newly planted sucker' }, { value: 'vegetative', label: 'Growing leaves and stem' }, { value: 'flowering', label: 'Flower bud has appeared' }, { value: 'bunch_development', label: 'Bunch is developing' }, { value: 'harvest', label: 'Bunch is ready for harvest' }],
    tomato: [{ value: 'establishment', label: 'Recently transplanted' }, { value: 'vegetative', label: 'Growing leaves and stems' }, { value: 'flowering', label: 'Flowering and fruit setting' }, { value: 'fruiting', label: 'Fruits are growing' }, { value: 'harvest', label: 'Fruits are ripening or being picked' }],
    'irish potato': [{ value: 'establishment', label: 'Shoots have emerged' }, { value: 'vegetative', label: 'Growing leafy canopy' }, { value: 'tuber_initiation', label: 'Small tubers are forming' }, { value: 'bulking', label: 'Tubers are growing larger' }, { value: 'maturity', label: 'Crop is drying or ready to harvest' }],
  };
  const currentCrop = crops[cropFlowIndex];
  const currentDetails = currentCrop ? cropDetails[currentCrop] : undefined;
  const currentCropCatalogueId = currentCrop
    ? publishedCrops.find(entry => entry.canonical_name.toLowerCase() === currentCrop.toLowerCase())?.id ?? null
    : null;
  useEffect(() => {
    let cancelled = false;
    setPublishedVarieties([]);
    if (!currentCropCatalogueId) return () => { cancelled = true; };
    void fetchPublishedCropVarieties(currentCropCatalogueId)
      .then(entries => { if (!cancelled) setPublishedVarieties(entries); })
      .catch(error => console.error('Could not load published crop varieties:', error));
    return () => { cancelled = true; };
  }, [currentCropCatalogueId]);
  const currentVarietyIsPublished = publishedVarieties.some(entry => entry.id === currentDetails?.varietyId);
  const cropQuestions = [
    { key: 'variety', title: 'Which variety of ' + currentCrop + ' are you growing?', hint: 'If you do not know the variety, you can skip this.', optional: true },
    { key: 'plantingDate', title: 'When did you plant ' + currentCrop + ' — or when do you plan to plant it?', hint: 'This helps Omulimi understand the crop calendar.', optional: false },
    { key: 'growthStage', title: 'What does your ' + currentCrop + ' look like right now?', hint: 'Choose what you can see. Omulimi will not guess the growth stage.', optional: true },
    { key: 'areaSharePercent', title: 'Roughly what share of this farm is planted with ' + currentCrop + '?', hint: 'An estimate is fine. You can skip if you are not sure.', optional: true },
  ] as const;
  const currentQuestion = cropQuestions[cropQuestionIndex];
  const updateCurrentCrop = (patch: Partial<FarmCropDetailsInput>) => {
    if (!currentCrop) return;
    setCropDetails(current => ({ ...current, [currentCrop]: {
      ...(current[currentCrop] || { cropName: currentCrop, variety: null, plantingDate: null, areaSharePercent: null, inputSource: null, fertiliserManureApplied: null, growthStage: null }),
      ...patch, cropName: currentCrop,
    }}));
  };
  const advanceCropQuestion = () => {
    if (!currentCrop || !currentQuestion) return;
    if (currentQuestion.key === 'plantingDate' && !currentDetails?.plantingDate) { setSaveError('Please add the planting date, or the date you plan to plant this crop.'); return; }
    setSaveError('');
    if (cropQuestionIndex < cropQuestions.length - 1) { setCropQuestionIndex(index => index + 1); return; }
    if (cropFlowIndex < crops.length - 1) { setCropFlowIndex(index => index + 1); setCropQuestionIndex(0); return; }
    void submit();
  };
  const skipCropQuestion = () => {
    if (!currentQuestion?.optional) return;
    if (currentQuestion.key === 'growthStage') updateCurrentCrop({ growthStage: null });
    if (currentQuestion.key === 'areaSharePercent') updateCurrentCrop({ areaSharePercent: null });
    advanceCropQuestion();
  };
  return (
    <div className={presentation === "sheet" ? "fixed inset-0 z-50 flex items-end justify-center overflow-y-auto bg-black/65" : "fixed inset-0 z-50 overflow-y-auto bg-[#0E2319]"}>
      <div className={presentation === "sheet" ? "mx-auto flex max-h-[94vh] min-h-[88vh] w-full max-w-[430px] flex-col overflow-y-auto rounded-t-[26px] border border-white/10 bg-[#0E2319] px-4 pb-32 pt-[calc(env(safe-area-inset-top)+22px)]" : "mx-auto flex min-h-full w-full max-w-[430px] flex-col px-4 pb-32 pt-[calc(env(safe-area-inset-top)+22px)]"}>
        <div className="mb-6 flex items-start justify-between gap-3">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-[#A3B899]">OMULIMI · FARM PROFILE</p>
            <h1 className="mt-1 text-[27px] font-semibold tracking-[-0.04em] text-white">{title}</h1>
            <p className="mt-1 text-[13px] leading-5 text-[#A3B899]">A few details help Omulimi make its guidance relevant to this farm.</p>
          </div>
          {onCancel && <button onClick={onCancel} aria-label="Close" className="rounded-full p-2 text-[#A3B899]"><X className="h-5 w-5"/></button>}
        </div>

        <div className="mb-5 rounded-2xl border border-white/10 bg-[#142F22]/70 p-4">
          <div className="mb-2 flex items-center justify-between gap-2 text-[10px] font-semibold uppercase tracking-wider text-[#A3B899]"><span>STEP {stage + 1} OF 3</span><span>{stage === 0 ? 'Farm identity & location' : stage === 1 ? 'Choose your crops' : 'A few questions about each crop'}</span></div>
          <div className="h-1.5 overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full bg-[#34A853] transition-all duration-500" style={{ width: `${((stage + 1) / 3) * 100}%` }}/></div>
        </div>

        {stage === 0 && <>
          <section className="mb-4 rounded-[20px] border border-white/10 bg-[#142F22]/85 p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.035)]">
            <label htmlFor="farm-name" className="block text-sm font-semibold text-[#F1F7F2]">Farm name</label>
            <input id="farm-name" required type="text" maxLength={60} value={farmName} onChange={event => setFarmName(event.target.value)} placeholder="e.g. Home Farm" className="mt-2 w-full rounded-xl border border-white/10 bg-[#1B3A2A] px-3 py-3.5 text-sm text-[#F1F7F2] outline-none placeholder:text-[#8DA696] focus:border-[#34A853]" />
            <label htmlFor="farm-role" className="mt-4 block text-sm font-semibold text-[#F1F7F2]">Your role on this farm <span className="text-xs font-normal text-[#8DA696]">(optional)</span></label>
            <select id="farm-role" value={farmerRole} onChange={event => setFarmerRole(event.target.value as NonNullable<Farm['farmerRole']>)} className="mt-2 w-full rounded-xl border border-white/10 bg-[#1B3A2A] px-3 py-3 text-sm text-[#F1F7F2]">
              <option value="unknown">Choose if you wish</option>
              <option value="owner">I own this farm</option>
              <option value="manager">I manage this farm</option>
              <option value="tenant">I rent or lease this farm</option>
              <option value="worker">I work on this farm</option>
              <option value="family_member">I help manage a family farm</option>
              <option value="shared">We manage this farm together</option>
              <option value="other">Another arrangement</option>
            </select>
          </section>
          <FarmLocationSelector
            initialDistrictId={initialLocation?.districtUnitId}
            initialSubcountyId={initialLocation?.subcountyUnitId}
            initialDistrictName={initialLocation?.district.name}
            initialSubcountyName={initialLocation?.subcounty}
            initialParish={initialLocation?.parish}
            initialVillage={initialLocation?.village}
            onChange={setSelectedLocation}
          />
        </>}

        {stage === 1 && <>
          <section className="rounded-[20px] border border-white/10 bg-[#142F22]/85 p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.035)]">
            <label htmlFor="farm-size" className="block text-sm font-semibold text-[#F1F7F2]">Approximate farm size (acres) <span className="text-rose-700">*</span></label>
            <p className="mt-1 text-xs text-[#A3B899]">A rough estimate is fine. You can update it later.</p>
            <input id="farm-size" required type="number" inputMode="decimal" min="0.01" step="0.01" value={farmSizeAcres} onChange={event => setFarmSizeAcres(event.target.value)} placeholder="e.g. 2.5" className="mt-2 w-full rounded-xl border border-white/10 bg-[#1B3A2A] px-3 py-3.5 text-sm text-[#F1F7F2] outline-none focus:border-[#34A853]"/>
          </section>

          <section className="mt-4 rounded-[20px] border border-white/10 bg-[#142F22]/85 p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.035)]">
            <h2 className="font-semibold text-[#F1F7F2]">What do you grow on this farm?</h2>
            <p className="mt-1 text-xs text-[#A3B899]">Select all crops grown now or planned next.</p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              {[...new Set([...publishedCrops.map(entry => entry.canonical_name), ...SUPPORTED_CROP_NAMES])].map(crop => <button key={crop} type="button" onClick={() => toggleCrop(crop)} className={`rounded-xl border px-3 py-3 text-left text-sm ${crops.includes(crop) ? 'border-[#34A853] bg-[#1D3C2B] font-semibold text-[#EAF5EC]' : 'border-white/10 bg-[#1B3A2A] text-[#D0DED2]'}`}>{crops.includes(crop) ? '✓ ' : ''}{crop}{publishedCrops.some(entry => entry.canonical_name === crop) ? '' : ' · existing list'}</button>)}
            </div>

          </section>

          <section className="mt-4 rounded-[20px] border border-white/10 bg-[#142F22]/85 p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.035)]">
            <label htmlFor="farm-challenge" className="block text-sm font-semibold text-[#F1F7F2]">What is your biggest farming challenge? <span className="text-rose-700">*</span></label>
            <select id="farm-challenge" required value={biggestChallenge} onChange={event => setBiggestChallenge(event.target.value)} className="mt-2 w-full rounded-xl border border-white/10 bg-[#1B3A2A] px-3 py-3.5 text-sm text-[#F1F7F2] outline-none focus:border-[#34A853]">
              <option value="">Choose your biggest challenge</option>
              {CHALLENGES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </section>
        </>}

        {stage === 2 && currentCrop && currentQuestion && <>
          <section className="rounded-2xl border border-white/10 bg-[#142F22]/90 p-5">
            <div className="mb-4 flex items-center justify-between text-[11px] font-semibold text-[#78857b]">
              <span>CROP {cropFlowIndex + 1} OF {crops.length}</span>
              <span>QUESTION {cropQuestionIndex + 1} OF {cropQuestions.length}</span>
            </div>
            <p className="text-xs font-semibold uppercase tracking-wide text-[#A3B899]">Let's get to know your {currentCrop}</p>
            <h2 className="mt-2 text-xl font-semibold leading-snug text-[#F1F7F2]">{currentQuestion.title}</h2>
            <p className="mt-2 text-sm leading-relaxed text-[#A3B899]">{currentQuestion.hint}</p>
            {currentQuestion.key === 'variety' && <div className="mt-5 space-y-3">
              {publishedVarieties.length > 0 && <select value={currentVarietyIsPublished ? (currentDetails?.varietyId || '') : 'not_listed'} onChange={event => {
                const selected = publishedVarieties.find(entry => entry.id === event.target.value);
                if (selected) updateCurrentCrop({ varietyId: selected.id, variety: selected.canonical_name });
                else updateCurrentCrop({ varietyId: null, variety: null });
              }} className="w-full rounded-xl border border-white/10 bg-[#1B3A2A] px-3 py-3 text-sm text-[#F1F7F2]">
                <option value="not_listed">Not sure / not listed</option>
                {publishedVarieties.map(entry => <option key={entry.id} value={entry.id}>{entry.canonical_name}</option>)}
              </select>}
              {(!currentVarietyIsPublished || publishedVarieties.length === 0) && <input autoFocus type="text" value={currentDetails?.variety || ''} onChange={event => updateCurrentCrop({ varietyId: null, variety: event.target.value || null })} placeholder="Enter variety, if known" className="w-full rounded-xl border border-white/10 bg-[#1B3A2A] px-3 py-3 text-sm text-[#F1F7F2] outline-none placeholder:text-[#8DA696] focus:border-[#34A853]"/>}
            </div>}
            {currentQuestion.key === 'plantingDate' && <input autoFocus required type="date" value={currentDetails?.plantingDate || ''} onChange={event => updateCurrentCrop({ plantingDate: event.target.value || null })} className="mt-5 w-full rounded-xl border border-white/10 bg-[#1B3A2A] px-3 py-3 text-sm"/>}
            {currentQuestion.key === 'growthStage' && <select value={currentDetails?.growthStage || ''} onChange={event => updateCurrentCrop({ growthStage: event.target.value || null })} className="mt-5 w-full rounded-xl border border-white/10 bg-[#1B3A2A] px-3 py-3 text-sm text-[#F1F7F2]"><option value="">I'm not sure yet</option>{(cropStageOptions[currentCrop.toLowerCase()] || []).map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select>}
            {currentQuestion.key === 'areaSharePercent' && <div className="mt-5"><input type="number" min="0" max="100" step="1" inputMode="numeric" value={currentDetails?.areaSharePercent ?? ''} onChange={event => updateCurrentCrop({ areaSharePercent: event.target.value === '' ? null : Number(event.target.value) })} placeholder="e.g. 40" className="w-full rounded-xl border border-white/10 bg-[#1B3A2A] px-3 py-3 text-sm text-[#F1F7F2] outline-none placeholder:text-[#8DA696] focus:border-[#34A853]"/><p className="mt-1 text-xs text-[#8DA696]">Enter a percentage from 0 to 100.</p></div>}
          </section>
        </>}

        {saveError && <p role="alert" className="mt-4 rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{saveError}</p>}
        <div className="sticky bottom-0 z-20 -mx-4 mt-auto flex gap-3 border-t border-white/10 bg-[#0E2319]/90 px-4 pb-[calc(env(safe-area-inset-bottom)+12px)] pt-4 backdrop-blur-xl">
          {stage > 0 && <button type="button" onClick={() => { setSaveError(''); if (stage === 2 && cropQuestionIndex > 0) setCropQuestionIndex(index => index - 1); else if (stage === 2 && cropFlowIndex > 0) { setCropFlowIndex(index => index - 1); setCropQuestionIndex(3); } else setStage(stage - 1); }} className="flex-1 rounded-xl border border-white/15 bg-[#1B3A2A] px-4 py-3.5 text-sm font-semibold text-[#D6E8D8]">Back</button>}
          {stage === 0
            ? <button type="button" onClick={continueToDetails} className="flex-1 rounded-xl bg-[#238A4B] px-4 py-3.5 text-sm font-semibold text-white shadow-none transition-colors hover:bg-[#2B9B57]">Continue</button>
            : stage === 1
              ? <button type="button" onClick={() => { if (!validateFarmDetails()) return; setSaveError(''); setCropFlowIndex(0); setCropQuestionIndex(0); setStage(2); }} disabled={!selectedLocation || !farmSizeAcres || crops.length === 0 || !biggestChallenge} className="flex-1 rounded-xl bg-[#238A4B] px-4 py-3.5 text-sm font-semibold text-white disabled:opacity-50">Continue to crop details</button>
              : <button type="button" onClick={advanceCropQuestion} disabled={saving || (currentQuestion.key === 'plantingDate' && !currentDetails?.plantingDate)} className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#238A4B] px-4 py-3.5 text-sm font-semibold text-white disabled:opacity-50">
                {saving ? <><Loader2 className="h-4 w-4 animate-spin"/>Saving farm…</> : cropQuestionIndex === 3 && cropFlowIndex === crops.length - 1 ? <><Sprout className="h-4 w-4"/>Save farm profile</> : 'Next question'}
              </button>}
        </div>
        {stage === 2 && currentQuestion.optional && <button type="button" onClick={skipCropQuestion} disabled={saving} className="mt-2 w-full py-2 text-sm font-medium text-[#A3B899]">Skip this question</button>}
        {onCancel && <button onClick={onCancel} className="mt-3 w-full py-2 text-sm text-[#A3B899]">Cancel</button>}
      </div>
    </div>
  );
}
