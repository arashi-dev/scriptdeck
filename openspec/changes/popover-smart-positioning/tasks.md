# Tasks

## 1. Popover Positioning and Flex Layout

- [x] 1.1 Update CSS styles in `injector/ui-bundle.js` (`injectStyles`) so that `.agy-script-list` uses `flex: 1; min-height: 0; overflow-y: auto;` and remove fixed list `max-height: 380px`, verifying the list flexes within parent container constraints
- [x] 1.2 Implement headroom detection and smart upward flip in `togglePopoverMenu` in `injector/ui-bundle.js`, calculating `spaceBelow` and `spaceAbove`, flipping upward with `style.bottom` and `style.top = 'auto'` when `spaceBelow < 320 && spaceAbove > spaceBelow`, and dynamically assigning `style.maxHeight`
- [x] 1.3 Ensure `injector/menu-popover.js` maintains matching layout classes and flex behavior

## 2. Verification and Testing

- [x] 2.1 Create automated tests in `tests/popover-smart-positioning.test.js` verifying downward placement when space is ample, upward flipping when bottom space is constrained, dynamic `maxHeight` clamping, and stable anchor alignment during state transitions
- [x] 2.2 Run full test suite with `npm test` and verify all tests pass with zero regressions
