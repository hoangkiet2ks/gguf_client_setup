export function buildFaceUncoverPrompt(instruction, hasReference = false) {
  return [
    hasReference
      ? 'Edit image1 according to the instructions, removing the object obscuring the face and reconstructing the hidden face using image2 as the identity reference. Match the original head size, head angle and perspective in image1.'
      : 'Remove the object obscuring the face in this photographic portrait and reconstruct the hidden face naturally.',
    hasReference
      ? 'Use image2 for facial identity: eye shape, nose, lips and facial proportions. Adapt to the head orientation in image1 rather than copying the reference pose or enlarging the head.'
      : 'Reconstruct the hidden facial portions as a coherent natural face, guided by the visible facial features, head angle, perspective and expression.',
    ...(hasReference ? ['Image1 is the original photograph to edit. Image2 is the facial identity reference: use its facial proportions, eyes, nose and mouth to reconstruct the hidden face in image1. Do not copy the hair color, hairstyle, accessories, clothing, pose or background from image2. Match the head angle and lighting of image1.'] : []),
    'Where the removed object overlaps hair or background, reconstruct that surface instead of extending the face into it.',
    'Match the surrounding lighting, skin tone, sharpness and photographic texture. Blend the repaired edges naturally.',
    'Maintain photographic rendering: natural skin detail and realistic eyes. Do not turn the face into an anime drawing, illustration, doll, or plastic mask. Do not enlarge the eyes or exaggerate eyelashes, blush or makeup.',
    'Keep the visible hand, palm and fingers attached naturally to the original wrist. Remove the phone, not the hand. Reconstruct only missing occluded hand portions if necessary. Do not replace the hand with neck or facial skin.',
    'Keep unrelated areas, clothing, body, hands and background unchanged. Do not add jewelry, collars or text.',
    `Additional edit instructions: ${instruction.trim()}`,
  ].join(' ');
}
