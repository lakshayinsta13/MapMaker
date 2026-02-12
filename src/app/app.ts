import { Component } from '@angular/core';
import { Blueprint } from './modules/blueprint-2d/blueprint/blueprint';
import { ViewerComponent } from './modules/viewer-3d/viewer/viewer';

type Mode = 'select' | 'wall' | 'pan';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [Blueprint, ViewerComponent],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class AppComponent {
  mode: Mode = 'wall';

  setMode(m: Mode) {
    this.mode = m;
  }

  generate3D() {
    console.log('Generate 3D clicked');
  }
}
