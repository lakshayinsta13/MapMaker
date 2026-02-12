import { Injectable } from '@angular/core';
import { BehaviorSubject } from 'rxjs';

export type Wall2D = {
  id: string;
  x1: number; y1: number;
  x2: number; y2: number;
  thickness: number;  // px for now
  height: number;     // px for now
};

@Injectable({ providedIn: 'root' })
export class PlanService {

  private wallsSubject = new BehaviorSubject<Wall2D[]>([]);
  walls$ = this.wallsSubject.asObservable();

  /** Get current walls (snapshot) */
  getWalls(): Wall2D[] {
    return this.wallsSubject.value;
  }

  /** Add wall */
  addWall(wall: Omit<Wall2D, 'id'>) {
    const newWall: Wall2D = {
      id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()),
      ...wall,
    };

    this.wallsSubject.next([...this.wallsSubject.value, newWall]);
  }

  /** Remove a wall by id */
  removeWall(id: string) {
    this.wallsSubject.next(this.wallsSubject.value.filter(w => w.id !== id));
  }

  /** Clear all */
  clear() {
    this.wallsSubject.next([]);
  }

  /** Replace all (useful for load project later) */
  setWalls(walls: Wall2D[]) {
    this.wallsSubject.next(walls);
  }
}
