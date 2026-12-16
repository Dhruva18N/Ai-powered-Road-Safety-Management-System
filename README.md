# RoadVision AI — Intelligent Road Monitoring & Management System

RoadVision AI is a full-stack smart-city road infrastructure monitoring, reporting, computer vision analysis, and maintenance dispatch platform built for Bengaluru municipal zones.

## Core Capabilities

- **5-Step Citizen Reporting & Voice AI**: Multi-file photo/video upload (`POST /api/uploads`), browser video keyframe extraction, multilingual voice parsing (`POST /api/ai/parse-voice`), GPS + interactive Leaflet pin placement, and geospatial duplicate detection (`POST /api/reports/check-duplicate`).
- **Server-Side Computer Vision Pipeline**: Uses `@google/genai` (`gemini-4-hydrogen`) on the Express server (`POST /api/ai/analyze`) to detect potholes, alligator cracks, waterlogging, and road deformation with normalized bounding boxes, confidence scores, severity classification, and repair cost estimates.
- **Smart Priority Scoring Engine**: Computes 0–100 priority scores (`POST /api/priority/calculate`) weighted by severity, proximity to Bengaluru hospitals/schools/corridors, community confirmations, traffic blockage, age, and live rainfall.
- **Interactive GIS Map & Route Optimizer**: OpenStreetMap + Leaflet map with severity markers, damage concentration heatmap, live crew locations, and priority-weighted inspection route optimization (`POST /api/routes/optimize`).
- **Weather-Aware & Predictive Maintenance**: Integrates Open-Meteo Bengaluru rainfall telemetry (`GET /api/weather/bengaluru`) with corridor health scores and deterioration forecasts.
- **Before-and-After Repair Verification**: Maintenance squads upload before/after photographs evaluated via AI visual comparison (`POST /api/ai/verify-repair`), followed by citizen verification.
- **Role-Based Access & Cloud Firestore**: Supports Citizen, Government Official, Maintenance Squad, and Administrator portals backed by Google Auth, hardened `firestore.rules`, and instant Demo Mode.

## Local Setup & Run

```bash
npm install
npm run dev
```

The Express + Vite server listens on `http://localhost:3000`. Configure `GEMINI_API_KEY` in environment secrets to enable live AI vision and voice extraction endpoints.

## Production Build

```bash
npm run build
npm start
```
