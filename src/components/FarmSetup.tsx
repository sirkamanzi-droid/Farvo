import { useState } from 'react';
import { Loader2, Sprout, X } from 'lucide-react';
import { DISTRICTS } from '../data/districts';
import { SUPPORTED_CROP_NAMES } from '../data/supportedCrops';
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
    <div className="fixed inset-0 z-50 overflow-y-auto bg-[#f1ebdc]">
      <div className="mx-auto flex min-h-full w-full max-w-xl flex-col px-4 py-7 sm:px-6">
        <div className="mb-6 flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-[#56715f]">Omulimi · Farm profile</p>
            <h1 className="mt-1 text-2xl font-semibold text-[#1d2d27]">{title}</h1>
            <p className="mt-1 text-sm text-[#66746b]">A few details help Omulimi make its guidance relevant to this farm.</p>
          </div>
          {onCancel && <button onClick={onCancel} aria-label="Close" className="rounded-full p-2 text-[#66746b]"><X className="h-5 w-5"/></button>}
        </div>

        <div className="mb-5">
          <div className="mb-2 flex items-center justify-between text-xs font-semibold text-[#56715f]"><span>STEP {stage + 1} OF 3</span><span>{stage === 0 ? 'Farm identity & location' : stage === 1 ? 'Choose your crops' : 'A few questions about each crop'}</span></div>
          <div className="h-1.5 overflow-hidden rounded-full bg-[#e2dac9]"><div className="h-full rounded-full bg-[#285b40] transition-all" style={{ width: `${((stage + 1) / 3) * 100}%` }}/></div>
        </div>

        {stage === 0 && <>
          <section className="mb-4 rounded-2xl border border-[#e6dcc8] bg-[#faf7ef] p-4">
            <label htmlFor="farm-name" className="block text-sm font-semibold text-[#1d2d27]">Farm name</label>
            <input id="farm-name" required type="text" maxLength={60} value={farmName} onChange={event => setFarmName(event.target.value)} placeholder="e.g. Home Farm" className="mt-2 w-full rounded-xl border border-[#e6dcc8] bg-white px-3 py-3 text-sm text-[#1d2d27] outline-none focus:border-[#285b40]" />
            <label htmlFor="farm-role" className="mt-4 block text-sm font-semibold text-[#1d2d27]">Your role on this farm <span className="text-xs font-normal text-[#879188]">(optional)</span></label>
            <select id="farm-role" value={farmerRole} onChange={event => setFarmerRole(event.target.value as NonNullable<Farm['farmerRole']>)} className="mt-2 w-full rounded-xl border border-[#e6dcc8] bg-white px-3 py-3 text-sm text-[#1d2d27]">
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
          <section className="rounded-2xl border border-[#e6dcc8] bg-[#faf7ef] p-4">
            <label htmlFor="farm-size" className="block text-sm font-semibold text-[#1d2d27]">Approximate farm size (acres) <span className="text-rose-700">*</span></label>
            <p className="mt-1 text-xs text-[#66746b]">A rough estimate is fine. You can update it later.</p>
            <input id="farm-size" required type="number" inputMode="decimal" min="0.01" step="0.01" value={farmSizeAcres} onChange={event => setFarmSizeAcres(event.target.value)} placeholder="e.g. 2.5" className="mt-2 w-full rounded-xl border border-[#e6dcc8] bg-white px-3 py-3 text-sm"/>
          </section>

          <section className="mt-4 rounded-2xl border border-[#e6dcc8] bg-[#faf7ef] p-4">
            <h2 className="font-semibold text-[#1d2d27]">What do you grow on this farm?</h2>
            <p className="mt-1 text-xs text-[#66746b]">Select all crops grown now or planned next.</p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              {SUPPORTED_CROP_NAMES.map(crop => <button key={crop} type="button" onClick={() => toggleCrop(crop)} className={`rounded-xl border px-3 py-3 text-left text-sm ${crops.includes(crop) ? 'border-[#285b40] bg-[#e7eddf] font-semibold text-[#174432]' : 'border-[#e6dcc8] bg-white text-[#536158]'}`}>{crops.includes(crop) ? '✓ ' : ''}{crop}</button>)}
            </div>

          </section>

          <section className="mt-4 rounded-2xl border border-[#e6dcc8] bg-[#faf7ef] p-4">
            <label htmlFor="farm-challenge" className="block text-sm font-semibold text-[#1d2d27]">What is your biggest farming challenge? <span className="text-rose-700">*</span></label>
            <select id="farm-challenge" required value={biggestChallenge} onChange={event => setBiggestChallenge(event.target.value)} className="mt-2 w-full rounded-xl border border-[#e6dcc8] bg-white px-3 py-3 text-sm">
              <option value="">Choose your biggest challenge</option>
              {CHALLENGES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </section>
        </>}

        {stage === 2 && currentCrop && currentQuestion && <>
          <section className="rounded-2xl border border-[#e6dcc8] bg-[#faf7ef] p-5">
            <div className="mb-4 flex items-center justify-between text-[11px] font-semibold text-[#78857b]">
              <span>CROP {cropFlowIndex + 1} OF {crops.length}</span>
              <span>QUESTION {cropQuestionIndex + 1} OF {cropQuestions.length}</span>
            </div>
            <p className="text-xs font-semibold uppercase tracking-wide text-[#56715f]">Let's get to know your {currentCrop}</p>
            <h2 className="mt-2 text-xl font-semibold leading-snug text-[#1d2d27]">{currentQuestion.title}</h2>
            <p className="mt-2 text-sm leading-relaxed text-[#66746b]">{currentQuestion.hint}</p>
            {currentQuestion.key === 'variety' && <input autoFocus type="text" value={currentDetails?.variety || ''} onChange={event => updateCurrentCrop({ variety: event.target.value || null })} placeholder="Enter variety, if known" className="mt-5 w-full rounded-xl border border-[#e6dcc8] bg-white px-3 py-3 text-sm"/>}
            {currentQuestion.key === 'plantingDate' && <input autoFocus required type="date" value={currentDetails?.plantingDate || ''} onChange={event => updateCurrentCrop({ plantingDate: event.target.value || null })} className="mt-5 w-full rounded-xl border border-[#e6dcc8] bg-white px-3 py-3 text-sm"/>}
            {currentQuestion.key === 'growthStage' && <select value={currentDetails?.growthStage || ''} onChange={event => updateCurrentCrop({ growthStage: event.target.value || null })} className="mt-5 w-full rounded-xl border border-[#e6dcc8] bg-white px-3 py-3 text-sm"><option value="">I'm not sure yet</option>{(cropStageOptions[currentCrop.toLowerCase()] || []).map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select>}
            {currentQuestion.key === 'areaSharePercent' && <div className="mt-5"><input type="number" min="0" max="100" step="1" inputMode="numeric" value={currentDetails?.areaSharePercent ?? ''} onChange={event => updateCurrentCrop({ areaSharePercent: event.target.value === '' ? null : Number(event.target.value) })} placeholder="e.g. 40" className="w-full rounded-xl border border-[#e6dcc8] bg-white px-3 py-3 text-sm"/><p className="mt-1 text-xs text-[#879188]">Enter a percentage from 0 to 100.</p></div>}
          </section>
        </>}

        {saveError && <p role="alert" className="mt-4 rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{saveError}</p>}
        <div className="mt-5 flex gap-3">
          {stage > 0 && <button type="button" onClick={() => { setSaveError(''); if (stage === 2 && cropQuestionIndex > 0) setCropQuestionIndex(index => index - 1); else if (stage === 2 && cropFlowIndex > 0) { setCropFlowIndex(index => index - 1); setCropQuestionIndex(3); } else setStage(stage - 1); }} className="flex-1 rounded-xl border border-[#b9c8b8] bg-white px-4 py-3.5 text-sm font-semibold text-[#285b40]">Back</button>}
          {stage === 0
            ? <button type="button" onClick={continueToDetails} className="flex-1 rounded-xl bg-[#174432] px-4 py-3.5 text-sm font-semibold text-white">Continue</button>
            : stage === 1
              ? <button type="button" onClick={() => { if (!validateFarmDetails()) return; setSaveError(''); setCropFlowIndex(0); setCropQuestionIndex(0); setStage(2); }} disabled={!selectedLocation || !farmSizeAcres || crops.length === 0 || !biggestChallenge} className="flex-1 rounded-xl bg-[#174432] px-4 py-3.5 text-sm font-semibold text-white disabled:opacity-50">Continue to crop details</button>
              : <button type="button" onClick={advanceCropQuestion} disabled={saving || (currentQuestion.key === 'plantingDate' && !currentDetails?.plantingDate)} className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#174432] px-4 py-3.5 text-sm font-semibold text-white disabled:opacity-50">
                {saving ? <><Loader2 className="h-4 w-4 animate-spin"/>Saving farm…</> : cropQuestionIndex === 3 && cropFlowIndex === crops.length - 1 ? <><Sprout className="h-4 w-4"/>Save farm profile</> : 'Next question'}
              </button>}
        </div>
        {stage === 2 && currentQuestion.optional && <button type="button" onClick={skipCropQuestion} disabled={saving} className="mt-2 w-full py-2 text-sm font-medium text-[#66746b]">Skip this question</button>}
        {onCancel && <button onClick={onCancel} className="mt-3 w-full py-2 text-sm text-[#66746b]">Cancel</button>}
      </div>
    </div>
  );
}
