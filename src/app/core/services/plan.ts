import { Injectable } from '@angular/core';
import { BehaviorSubject } from 'rxjs';

export type Wall2D = {
  x1: number; y1: number;
  x2: number; y2: number;
  thickness: number;
  height: number;
};

@Injectable({ providedIn: 'root' })
export class PlanService {
  private wallsSubject = new BehaviorSubject<Wall2D[]>([]);
  walls$ = this.wallsSubject.asObservable();

  getWalls(): Wall2D[] {
    return this.wallsSubject.value;
  }

  addWall(w: Wall2D) {
    this.wallsSubject.next([...this.wallsSubject.value, w]);
  }

  clear() {
    this.wallsSubject.next([]);
  }
}
