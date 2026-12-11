import { Component, ElementRef, viewChild } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';

@Component({
  selector: 'app-header',
  imports: [RouterLink, RouterLinkActive],
  templateUrl: './header.html',
  styleUrl: './header.scss',
  host: { '(document:click)': 'closeDashboardOnOutsideClick($event)' },
})
export class Header {
  private readonly dashboardMenu = viewChild<ElementRef<HTMLDetailsElement>>('dashboardMenu');

  protected closeDashboardOnOutsideClick(event: MouseEvent): void {
    const menu = this.dashboardMenu()?.nativeElement;
    if (menu?.open && event.target instanceof Node && !menu.contains(event.target)) {
      menu.open = false;
    }
  }
}
