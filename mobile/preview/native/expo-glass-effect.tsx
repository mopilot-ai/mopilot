// Test-only double for Liquid Glass in the web preview: never available, so callers always fall through to the solid fallback.
import React from 'react';
import { View, type ViewProps } from 'react-native';

export const isLiquidGlassAvailable = (): boolean => false;
export const GlassView = (props: ViewProps) => <View {...props} />;
