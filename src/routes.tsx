import { Navigate, Route, Routes } from 'react-router-dom';
import { Home } from './Home';
import { HelpPage } from './HelpPage';
import { SettingsRoute } from './SettingsRoute';
import { SpaceScan } from './scan/SpaceScan';
import { RoomScan } from './scan/room/RoomScan';
import { CalibrateStage } from './scan/CalibrateStage';
import { FieldPage } from './scan/field/FieldPage';
import { EditorRoute } from './editor/EditorRoute';
import { DisasterSetup } from './map/DisasterSetup';
import { MapSimulateStage } from './map/MapSimulateStage';
import { SimulationStage } from './simulation/SimulationStage';
import { ResultsStage } from './results/ResultsStage';
import { ReportStage } from './report/ReportStage';
import { DiagnosticsPage } from './diagnostics/DiagnosticsPage';
import { ProjectPage } from './library/ProjectPage';
import { ComparePage } from './compare/ComparePage';
import { ScoutPage } from './scout/ScoutPage';
import { CornerScan } from './scan/corner/CornerScan';
import { PlansPage } from './library/PlansPage';
import { Presenter, SciencePage } from './science/SciencePage';

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/help" element={<HelpPage />} />
      <Route path="/settings" element={<SettingsRoute />} />
      <Route path="/scan" element={<SpaceScan />} />
      <Route path="/scan/room" element={<RoomScan source="ar" key="ar" />} />
      <Route path="/scan/practice" element={<RoomScan source="practice" key="practice" />} />
      <Route path="/scan/camera" element={<CornerScan />} />
      <Route path="/scan/sweep" element={<RoomScan source="sweep" key="sweep" />} />
      {/* every other way of scanning is now the one scan; links and bookmarks to them still arrive */}
      <Route path="/scan/*" element={<Navigate to="/scan" replace />} />
      <Route path="/calibrate" element={<CalibrateStage />} />
      <Route path="/field" element={<FieldPage />} />
      <Route path="/draw" element={<EditorRoute />} />
      <Route path="/map" element={<DisasterSetup />} />
      <Route path="/map-simulate" element={<MapSimulateStage />} />
      <Route path="/mark" element={<EditorRoute />} />
      <Route path="/simulate" element={<SimulationStage />} />
      <Route path="/results" element={<ResultsStage />} />
      <Route path="/whatif" element={<ResultsStage whatIfOpen />} />
      <Route path="/report" element={<ReportStage />} />
      <Route path="/diagnostics" element={<DiagnosticsPage />} />
      <Route path="/project/:id" element={<ProjectPage />} />
      <Route path="/compare" element={<ComparePage />} />
      <Route path="/scout" element={<ScoutPage />} />
      <Route path="/plans" element={<PlansPage />} />
      <Route path="/science" element={<SciencePage />} />
      <Route path="/science/present" element={<Presenter />} />
      <Route path="*" element={<Home />} />
    </Routes>
  );
}
