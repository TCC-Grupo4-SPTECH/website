import { Component, OnDestroy, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { DetectionResult, SightingDetectionService } from '../../core/services/sighting-detection.service';

const ACCEPTED_TYPES = ['image/jpeg', 'image/png'];

type Stage = 'upload' | 'locating' | 'location' | 'detecting' | 'result';

interface Coordinates {
  latitude: number;
  longitude: number;
}

@Component({
  selector: 'app-home',
  imports: [ReactiveFormsModule],
  templateUrl: './home.html',
  styleUrl: './home.scss',
})
export class Home implements OnDestroy {
  protected readonly isDraggingOver = signal(false);
  protected readonly stage = signal<Stage>('upload');
  protected readonly previewUrl = signal<string | null>(null);
  protected readonly processedImageUrl = signal<string | null>(null);
  protected readonly detection = signal<DetectionResult | null>(null);
  protected readonly detectionFailed = signal(false);
  protected readonly locationError = signal<string | null>(null);
  protected readonly submittedCoordinates = signal<Coordinates | null>(null);

  protected readonly locationForm = new FormGroup({
    latitude: new FormControl<number | null>(null, [
      Validators.required,
      Validators.min(-90),
      Validators.max(90),
    ]),
    longitude: new FormControl<number | null>(null, [
      Validators.required,
      Validators.min(-180),
      Validators.max(180),
    ]),
  });

  private selectedFile: File | null = null;

  constructor(private readonly detectionService: SightingDetectionService) {}

  ngOnDestroy(): void {
    this.revokePreview();
  }

  protected onDragOver(event: DragEvent): void {
    event.preventDefault();
    this.isDraggingOver.set(true);
  }

  protected onDragLeave(event: DragEvent): void {
    event.preventDefault();
    this.isDraggingOver.set(false);
  }

  protected onDrop(event: DragEvent): void {
    event.preventDefault();
    this.isDraggingOver.set(false);
    this.handleFileList(event.dataTransfer?.files ?? null);
  }

  protected onFilesSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    this.handleFileList(input.files);
    input.value = '';
  }

  protected analyzeWithManualLocation(): void {
    if (!this.selectedFile) return;
    if (this.locationForm.invalid) {
      this.locationForm.markAllAsTouched();
      return;
    }

    const { latitude, longitude } = this.locationForm.getRawValue();
    if (latitude === null || longitude === null) return;
    void this.analyze(this.selectedFile, { latitude, longitude });
  }

  protected reset(): void {
    this.revokePreview();
    this.selectedFile = null;
    this.processedImageUrl.set(null);
    this.detection.set(null);
    this.detectionFailed.set(false);
    this.locationError.set(null);
    this.submittedCoordinates.set(null);
    this.locationForm.reset();
    this.stage.set('upload');
  }

  private handleFileList(fileList: FileList | null): void {
    const file = fileList ? Array.from(fileList).find((f) => ACCEPTED_TYPES.includes(f.type)) : undefined;
    if (!file) return;

    this.revokePreview();
    this.selectedFile = file;
    this.previewUrl.set(URL.createObjectURL(file));
    this.processedImageUrl.set(null);
    this.detection.set(null);
    this.detectionFailed.set(false);
    this.locationError.set(null);
    this.submittedCoordinates.set(null);
    this.locationForm.reset();
    this.stage.set('locating');
    void this.analyzeWithCurrentLocation(file);
  }

  private async analyzeWithCurrentLocation(file: File): Promise<void> {
    try {
      const position = await this.getCurrentPosition();
      const coordinates = {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
      };
      this.locationForm.setValue(coordinates);
      await this.analyze(file, coordinates);
    } catch (error) {
      this.locationError.set(this.getLocationErrorMessage(error));
      this.stage.set('location');
    }
  }

  private getCurrentPosition(): Promise<GeolocationPosition> {
    if (typeof window === 'undefined' || !window.isSecureContext) {
      return Promise.reject(new Error('secure-context'));
    }
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      return Promise.reject(new Error('unavailable'));
    }

    return new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 60000,
      });
    });
  }

  private getLocationErrorMessage(error: unknown): string {
    if (error instanceof Error && error.message === 'secure-context') {
      return 'A localização automática exige uma conexão HTTPS. Informe as coordenadas manualmente.';
    }
    if (error instanceof Error && error.message === 'unavailable') {
      return 'Este navegador não disponibiliza a localização automática. Informe as coordenadas manualmente.';
    }
    if (typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'number') {
      if (error.code === 1) {
        return 'A permissão de localização foi negada. Informe as coordenadas manualmente.';
      }
      if (error.code === 2) {
        return 'Não foi possível determinar sua localização. Informe as coordenadas manualmente.';
      }
      return 'A localização demorou demais para responder. Informe as coordenadas manualmente.';
    }

    return 'Não foi possível obter sua localização. Informe as coordenadas manualmente.';
  }

  private async analyze(file: File, coordinates: Coordinates): Promise<void> {
    this.stage.set('detecting');
    this.locationError.set(null);
    this.submittedCoordinates.set(coordinates);

    try {
      const result = await this.detectionService.detect(file, coordinates.latitude, coordinates.longitude);
      this.detection.set(result);
      this.processedImageUrl.set(result.processedImageUrl);
    } catch (error) {
      console.error('Could not analyze sighting image.', error);
      this.detectionFailed.set(true);
      this.detection.set({
        recognized: false,
        label: 'Não foi possível processar a imagem no momento.',
        processedImageUrl: null,
      });
    } finally {
      this.stage.set('result');
    }
  }

  private revokePreview(): void {
    const current = this.previewUrl();
    if (current) URL.revokeObjectURL(current);
  }
}
