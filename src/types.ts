export interface District {
  id: string;
  name: string;
  region: 'Central' | 'Eastern' | 'Northern' | 'Western';
  latitude: number;
  longitude: number;
  elevation?: number;
  mainCrops: string[];
  description: string;
}

export interface CurrentWeather {
  temperature: number;
  apparentTemperature?: number | null;
  rainfall: number | null;
  relativeHumidity: number | null;
  windSpeed: number | null;
  windDirection: number | null;
  weatherCode: number;
  soilTemperature?: number | null;
  soilMoisture?: number | null;
  evapotranspiration: number | null;
  uvIndex?: number;
  time: string;
}

export interface HourlyForecast {
  time: string;
  temperature: number;
  precipitationProbability: number | null;
  precipitation: number | null;
  weatherCode: number;
  windSpeed: number | null;
}

export interface DailyForecast {
  date: string;
  maxTemp: number;
  minTemp: number;
  precipitation: number | null;
  precipitationProbability: number | null;
  windSpeedMax: number | null;
  weatherCode: number;
  soilTempAvg?: number;
  evapotranspiration: number;
}

export interface WeatherData {
  current: CurrentWeather;
  hourly?: HourlyForecast[];
  daily: DailyForecast[];
  elevation: number;
  timezone: string;
}

export interface CropAdvisory {
  cropName: string;
  plantingScore: number;
  plantingAdvisory: string;
  growthAdvisory: string;
  harvestScore: number;
  harvestAdvisory: string;
  pestDiseaseRisk: 'Low' | 'Medium' | 'High';
  pestDiseaseAdvisory: string;
  irrigationGuidance: string;
}

export interface WeatherPrediction {
  districtName: string;
  summary: string;
  weeklyOutlook: string;
  cropAdvisories: CropAdvisory[];
  generalFarmingTips: string[];
  riskAlerts: string[];
}

export interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
}

export interface Farm {
  id: string;
  label: string;
  district: District;
  crop: string;
  latitude?: number | null;
  longitude?: number | null;
  locationAccuracyM?: number | null;
  locationSource?: 'phone_gps' | 'manual_pin' | 'legacy_district' | 'administrative_area';
  districtUnitId?: string | null;
  subcountyUnitId?: string | null;
  parishUnitId?: string | null;
  villageUnitId?: string | null;
  locationCapturedAt?: string | null;
  locationLabel?: string | null;
  village?: string | null;
  parish?: string | null;
  subcounty?: string | null;
  farmerRole?: 'owner' | 'manager' | 'tenant' | 'worker' | 'family_member' | 'shared' | 'other' | 'unknown';
  farmSizeAcres?: number | null;
  biggestChallenge?: string | null;
  locationVerificationStatus?: 'verified' | 'location_unverified' | 'legacy';
}
