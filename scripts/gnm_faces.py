"""Multi-candidate portrait gate using Google's existing landmark detector.

IterativeDetector localizes at most one face, so len(boxes)==1 cannot reject
multiple faces. Retain two sliding-window candidates and reject ambiguity.
Confidence is an upstream uncertainty score, not a calibrated probability.
"""
from gnm.prediction.predictors.detectors.sliding_window_detector import SlidingWindowDetector


def portrait_detector(model):
    return SlidingWindowDetector(model=model, roi_size_ratios=(0.65, 0.95),
        overlap=0.5, padding=0.05, top_k=2, min_confidence=0.97)


def single_face(detector, pixels):
    boxes = detector.predict_from_image(pixels)
    if len(boxes) != 1:
        raise ValueError('Use exactly one clear portrait face')
    return boxes[0]
