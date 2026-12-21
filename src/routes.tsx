import { Navigate, Route, Routes } from 'react-router-dom';
import { Home } from './home/Home';
import { HelpPage } from './help/HelpPage';
import { SettingsPage } from './SettingsPage';
import { SpaceScan } from './scan/SpaceScan';
import { RoomScan } from './scan/room/RoomScan';
import { FieldPage } from './scan/field/FieldPage';
import { EditorRoute } from './editor/EditorRoute';
import { DisasterSetup } from './map/DisasterSetup';
import { MapSimulateStage } from './map/MapSimulateStage';
import { SimulationStage } from './simulation/SimulationStage';
import { ResultsStage } from './results/ResultsStage';
import { DiagnosticsPage } from './diagnostics/DiagnosticsPage';
import { ProjectPage } from './library/ProjectPage';
import { ComparePage } from './compare/ComparePage';
import { ScoutPage } from './scout/ScoutPage';
import { Furnish } from './scan/Furnish';
import { FinalCheck } from './scan/FinalCheck';
import { CornerScan } from './scan/corner/CornerScan';
import { PlansPage } from './library/PlansPage';
import { SciencePage } from './science/SciencePage';

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/help" element={<HelpPage />} />
      <Route path="/settings" element={<SettingsPage />} />
      <Route path="/scan" element={<SpaceScan />} />
      <Route path="/scan/room" element={<RoomScan source="ar" key="ar" />} />
      <Route path="/scan/practice" element={<RoomScan source="practice" key="practice" />} />
      <Route path="/scan/camera" element={<CornerScan />} />
      <Route path="/scan/furnish" element={<Furnish />} />
      <Route path="/scan/mark" element={<EditorRoute />} />
      <Route path="/scan/check" element={<FinalCheck />} />
      <Route path="/scan/setup" element={<Navigate to="/scan/furnish" replace />} />
      {/* every other way of scanning is now the one scan; links and bookmarks to them still arrive */}
      <Route path="/scan/*" element={<Navigate to="/scan" replace />} />
      <Route path="/field" element={<FieldPage />} />
      <Route path="/draw" element={<EditorRoute />} />
      <Route path="/map" element={<DisasterSetup />} />
      <Route path="/map-simulate" element={<MapSimulateStage />} />
      <Route path="/mark" element={<EditorRoute />} />
      <Route path="/simulate" element={<SimulationStage />} />
      <Route path="/results" element={<ResultsStage />} />
      <Route path="/whatif" element={<ResultsStage whatIfOpen />} />
      {/* the report is the results page now; links to it still arrive */}
      <Route path="/report" element={<Navigate to="/results" replace />} />
      <Route path="/diagnostics" element={<DiagnosticsPage />} />
      <Route path="/project/:id" element={<ProjectPage />} />
      <Route path="/compare" element={<ComparePage />} />
      <Route path="/scout" element={<ScoutPage />} />
      <Route path="/plans" element={<PlansPage />} />
      <Route path="/science" element={<SciencePage />} />
      <Route path="*" element={<Home />} />
    </Routes>
  );
}
