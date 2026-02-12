import { CommonModule } from '@angular/common';
import { Component, ViewChild } from '@angular/core';
import { Blueprint } from './modules/blueprint-2d/blueprint/blueprint';
import { ViewerComponent } from './modules/viewer-3d/viewer/viewer';
import { PlanService, ItemKind } from './core/services/plan';
import { FormsModule } from '@angular/forms';

type Mode = 'select' | 'wall' | 'pan' | 'door' | 'window' | 'room' | 'item';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [CommonModule, FormsModule, Blueprint, ViewerComponent],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class AppComponent {
  mode: Mode = 'wall';
  view: '2d' | '3d' = '2d';

  snapGrid = true;
  angleSnap = true;

  // Furniture
  itemKind: ItemKind = 'table';

  @ViewChild(Blueprint) blueprint?: Blueprint;

  constructor(public plan: PlanService) { }

  setMode(m: Mode) { this.mode = m; }

  undo() { this.plan.undo(); }
  redo() { this.plan.redo(); }

  deleteSelected() { this.blueprint?.deleteSelected(); }

  clearAll() { this.plan.clearAll(); }

  toggleView() { this.view = this.view === '2d' ? '3d' : '2d'; }

  toggleSnap() { this.snapGrid = !this.snapGrid; }
  toggleAngleSnap() { this.angleSnap = !this.angleSnap; }

  saveProject() {
    const json = this.plan.exportJSON();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);

    const a = document.createElement('a');
    a.href = url;
    a.download = 'my-plan.json';
    a.click();

    URL.revokeObjectURL(url);
  }

  loadProject(file: File | null) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        this.plan.loadFromJSON(String(reader.result || ''));
      } catch (err: any) {
        alert('Invalid project file: ' + (err?.message || err));
      }
    };
    reader.readAsText(file);
  }
}
