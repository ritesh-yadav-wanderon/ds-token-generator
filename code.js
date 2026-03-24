"use strict";
/// <reference path="./node_modules/@figma/plugin-typings/index.d.ts" />
figma.on('run', () => {
    figma.showUI(__html__, { width: 340, height: 280, title: 'DS Bridge — Tokens' });
});
figma.ui.onmessage = async (msg) => {
    var _a;
    if (msg.type === 'export') {
        try {
            figma.ui.postMessage({ type: 'status', text: 'Reading variables…' });
            const tokens = await buildTokenTree();
            figma.ui.postMessage({ type: 'done', json: JSON.stringify(tokens, null, 2) });
        }
        catch (err) {
            figma.ui.postMessage({ type: 'error', text: (_a = err.message) !== null && _a !== void 0 ? _a : 'Unknown error' });
        }
    }
    if (msg.type === 'close')
        figma.closePlugin();
};
async function buildTokenTree() {
    const root = {};
    await extractVariableTokens(root);
    await extractStyleTokens(root);
    return root;
}
async function extractVariableTokens(root) {
    const collections = await figma.variables.getLocalVariableCollectionsAsync();
    for (const collection of collections) {
        const modeId = collection.defaultModeId;
        for (const variableId of collection.variableIds) {
            const variable = await figma.variables.getVariableByIdAsync(variableId);
            if (!variable)
                continue;
            const raw = variable.valuesByMode[modeId];
            if (raw === undefined)
                continue;
            const $type = inferVariableType(variable.name, variable.resolvedType);
            let $value = null;
            if (isAlias(raw)) {
                const aliasId = raw.id;
                const referenced = await figma.variables.getVariableByIdAsync(aliasId);
                if (!referenced)
                    continue;
                $value = '{' + referenced.name.replace(/\//g, '.').replace(/\s+/g, '-') + '}';
            }
            else {
                $value = resolvePrimitive(raw, variable.resolvedType);
            }
            if ($value === null)
                continue;
            setNestedToken(root, variable.name, { $value, $type });
        }
    }
}
async function extractStyleTokens(root) {
    const textStyles = await figma.getLocalTextStylesAsync();
    for (const style of textStyles) {
        const basePath = 'typography/' + style.name.replace(/\s+/g, '-').replace(/\//g, '/');
        if (style.fontName) {
            setNestedToken(root, basePath + '/fontFamily', {
                $value: style.fontName.family,
                $type: 'fontFamilies'
            });
            setNestedToken(root, basePath + '/fontWeight', {
                $value: fontWeightFromStyle(style.fontName.style),
                $type: 'fontWeight'
            });
        }
        if (typeof style.fontSize === 'number') {
            setNestedToken(root, basePath + '/fontSize', {
                $value: style.fontSize,
                $type: 'fontSizes'
            });
        }
        if (typeof style.lineHeight === 'object' && style.lineHeight.unit !== 'AUTO') {
            const lhValue = style.lineHeight.unit === 'PERCENT'
                ? (style.lineHeight.value / 100).toFixed(2)
                : style.lineHeight.value;
            setNestedToken(root, basePath + '/lineHeight', {
                $value: lhValue,
                $type: 'lineHeights'
            });
        }
        if (typeof style.letterSpacing === 'object') {
            const lsValue = style.letterSpacing.unit === 'PERCENT'
                ? style.letterSpacing.value + '%'
                : style.letterSpacing.value + 'px';
            setNestedToken(root, basePath + '/letterSpacing', {
                $value: lsValue,
                $type: 'letterSpacing'
            });
        }
    }
    const effectStyles = await figma.getLocalEffectStylesAsync();
    for (const style of effectStyles) {
        const basePath = 'effect/' + style.name.replace(/\s+/g, '-').replace(/\//g, '/');
        for (let i = 0; i < style.effects.length; i++) {
            const effect = style.effects[i];
            const suffix = style.effects.length > 1 ? '/' + i : '';
            if (effect.type === 'DROP_SHADOW' || effect.type === 'INNER_SHADOW') {
                setNestedToken(root, basePath + suffix, {
                    $value: {
                        color: rgbToHex(effect.color.r, effect.color.g, effect.color.b, effect.color.a),
                        offsetX: effect.offset.x + 'px',
                        offsetY: effect.offset.y + 'px',
                        blur: effect.radius + 'px',
                        spread: ('spread' in effect ? effect.spread : 0) + 'px'
                    },
                    $type: 'shadow'
                });
            }
            if (effect.type === 'LAYER_BLUR' || effect.type === 'BACKGROUND_BLUR') {
                setNestedToken(root, basePath + suffix, {
                    $value: effect.radius + 'px',
                    $type: 'blur'
                });
            }
        }
    }
}
function isAlias(raw) {
    return (typeof raw === 'object' &&
        raw !== null &&
        'type' in raw &&
        raw.type === 'VARIABLE_ALIAS');
}
function resolvePrimitive(raw, resolvedType) {
    if (resolvedType === 'COLOR') {
        const c = raw;
        if (typeof c.r !== 'number')
            return null;
        return rgbToHex(c.r, c.g, c.b, c.a);
    }
    if (resolvedType === 'FLOAT')
        return raw;
    if (resolvedType === 'STRING')
        return raw;
    if (resolvedType === 'BOOLEAN')
        return String(raw);
    return null;
}
function inferVariableType(name, resolvedType) {
    const lower = name.toLowerCase();
    if (resolvedType === 'COLOR')
        return 'color';
    if (resolvedType === 'BOOLEAN')
        return 'other';
    if (resolvedType === 'STRING') {
        if (lower.includes('font') || lower.includes('family'))
            return 'fontFamilies';
        return 'other';
    }
    if (lower.includes('font-size') ||
        lower.includes('fontsize') ||
        lower.match(/\btype\b/) ||
        lower.match(/\btext\b.*size/))
        return 'fontSizes';
    if (lower.includes('font-weight') ||
        lower.includes('fontweight') ||
        lower.includes('weight'))
        return 'fontWeight';
    if (lower.includes('line-height') || lower.includes('lineheight'))
        return 'lineHeights';
    if (lower.includes('letter-spacing') || lower.includes('letterspacing'))
        return 'letterSpacing';
    if (lower.includes('radius') || lower.includes('rounded') || lower.includes('corner'))
        return 'borderRadius';
    if (lower.includes('opacity'))
        return 'opacity';
    if (lower.includes('blur') || lower.includes('shadow'))
        return 'number';
    if (lower.includes('duration') || lower.includes('motion'))
        return 'duration';
    return 'dimension';
}
function setNestedToken(root, path, token) {
    const parts = path.split('/').map(p => p.trim()).filter(Boolean);
    if (parts.length === 0)
        return;
    let current = root;
    for (let i = 0; i < parts.length - 1; i++) {
        const key = parts[i];
        if (typeof current[key] !== 'object' || current[key] === null) {
            current[key] = {};
        }
        if ('$value' in current[key])
            return;
        current = current[key];
    }
    const leafKey = parts[parts.length - 1];
    if (leafKey in current && !('$value' in current[leafKey]))
        return;
    current[leafKey] = token;
}
function rgbToHex(r, g, b, a) {
    const toHex = (v) => Math.round(v * 255).toString(16).padStart(2, '0');
    const hex = '#' + toHex(r) + toHex(g) + toHex(b);
    if (a !== undefined && a < 1) {
        return hex + toHex(a);
    }
    return hex;
}
function fontWeightFromStyle(style) {
    const lower = style.toLowerCase();
    if (lower.includes('thin'))
        return 100;
    if (lower.includes('extralight') || lower.includes('extra light'))
        return 200;
    if (lower.includes('light'))
        return 300;
    if (lower.includes('medium'))
        return 500;
    if (lower.includes('semibold') || lower.includes('semi bold'))
        return 600;
    if (lower.includes('extrabold') || lower.includes('extra bold'))
        return 800;
    if (lower.includes('black') || lower.includes('heavy'))
        return 900;
    if (lower.includes('bold'))
        return 700;
    return 400;
}
