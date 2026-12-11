import { Routes } from '@angular/router';
import { Dashboard } from './pages/dashboard/dashboard';
import { Home } from './pages/home/home';

export const routes: Routes = [
  { path: 'dashboard', component: Dashboard },
  { path: 'avistamento', component: Home },
  {
    path: 'avistamentos',
    loadComponent: () => import('./pages/sightings/camera-list/camera-list').then((module) => module.CameraList),
  },
  {
    path: 'avistamentos/:cameraId',
    loadComponent: () => import('./pages/sightings/camera-sightings/camera-sightings').then((module) => module.CameraSightings),
  },
  { path: 'analises', redirectTo: 'analises/queimadas', pathMatch: 'full' },
  { 
    path: 'analises/queimadas', loadComponent: () => import('./pages/analysis/fire-analysis/fire-analysis').then((m) => m.FireAnalysisPage) 
  },
  { 
    path: 'analises/desmatamento', loadComponent: () => import('./pages/analysis/deforestation-analysis/deforestation-analysis').then((m) => m.DeforestationAnalysisPage) 
  },
  { path: '**', redirectTo: 'dashboard' },
];
