/** Keep touch scrolling while preventing browser pinch and double-tap zoom. */
export function installViewportGestures() {
  const preventGesture = (event: Event) => event.preventDefault();
  const preventPinchWheel = (event: WheelEvent) => {
    if (event.ctrlKey) event.preventDefault();
  };
  document.addEventListener('gesturestart', preventGesture, { passive: false });
  document.addEventListener('gesturechange', preventGesture, { passive: false });
  document.addEventListener('wheel', preventPinchWheel, { passive: false });
  return () => {
    document.removeEventListener('gesturestart', preventGesture);
    document.removeEventListener('gesturechange', preventGesture);
    document.removeEventListener('wheel', preventPinchWheel);
  };
}
